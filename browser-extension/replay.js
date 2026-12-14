function applyReplayChange(state, {op, path, value}) {
    if (!["add", "remove", "replace"].includes(op) || typeof path !== "string") {
        throw new Error("리플레이에 지원하지 않는 변경 형식이 있습니다.");
    }
    if (path === "" && op !== "remove") return structuredClone(value);
    if (!path.startsWith("/")) throw new Error("리플레이의 변경 경로가 올바르지 않습니다.");

    const keys = path.slice(1).split("/").map(key => key.replaceAll("~1", "/").replaceAll("~0", "~"));
    if (keys.some(key => ["__proto__", "constructor", "prototype"].includes(key))) {
        throw new Error("리플레이의 변경 경로가 올바르지 않습니다.");
    }
    const key = keys.pop();
    let target = state;
    for (const part of keys) {
        if (!target || !Object.hasOwn(target, part)) throw new Error("리플레이 변경이 누락되었습니다.");
        target = target[part];
    }
    if (Array.isArray(target)) {
        const index = key === "-" && op === "add" ? target.length : Number(key);
        if (!Number.isInteger(index) || index < 0 || index > target.length ||
            (op !== "add" && index === target.length)) {
            throw new Error("리플레이의 배열 위치가 올바르지 않습니다.");
        }
        target.splice(index, op === "add" ? 0 : 1, ...(op === "remove" ? [] : [structuredClone(value)]));
    } else if (op === "remove") {
        if (!target || !Object.hasOwn(target, key)) throw new Error("리플레이 변경이 누락되었습니다.");
        delete target[key];
    } else {
        if (!target || (op === "replace" && !Object.hasOwn(target, key))) {
            throw new Error("리플레이 변경이 누락되었습니다.");
        }
        target[key] = structuredClone(value);
    }
    return state;
}

function cardLabel(card) {
    if (!card) return "카드";
    const specials = {Dog: "개", Sparrow: "참새", Phoenix: "봉황", Dragon: "용"};
    if (Object.hasOwn(specials, card.type)) return specials[card.type];
    const number = Number(card.number);
    if (!Number.isInteger(number) || number < 2 || number > 14) return "카드";
    const faces = {11: "J", 12: "Q", 13: "K", 14: "A"};
    const suits = {
        A: "별", B: "하트", C: "번개", D: "구름",
        Red: "빨강", Green: "초록", Blue: "파랑", Black: "검정",
        Sword: "칼", Pagoda: "탑", Star: "별", Jade: "옥"
    };
    const suit = Object.hasOwn(suits, card.type) ? suits[card.type] + " " : "";
    return suit + (faces[number] ?? number);
}

function playbackFrame(state, atMs, order, previous) {
    const seatsInState = new Map(state.players.map(player => [String(player.id), player]));
    const seat = index => {
        const player = state.players.find(entry => entry.index === index);
        return player ? order.get(String(player.id)) : null;
    };
    const exchanges = [];
    const captures = [];
    if (previous?.round === state.round) {
        for (const [id, player] of seatsInState) {
            const before = previous.players.get(player.index);
            if (!before) continue;
            const sentTo = (player.sends ?? []).filter(index => !before.sends.has(index));
            const removed = Array.from(before.hand).filter(([cardId]) => !player.cards?.some(card => card.id === cardId));
            for (const index of sentTo) {
                const receiver = seat(index);
                if (receiver === null) continue;
                const received = state.players.find(entry => entry.index === index)?.receivedCard ?? [];
                const prior = previous.players.get(index);
                const card = removed.find(([cardId]) =>
                    received.some(entry => entry.id === cardId && !prior?.received.has(cardId))
                ) ?? (sentTo.length === 1 && removed.length === 1 ? removed[0] : null);
                exchanges.push({sender: order.get(id), receiver, card: card?.[1] ?? null});
            }
            const won = (player.wins ?? []).filter(card => !before.won.has(card.id));
            if (won.length) captures.push({by: order.get(id), cards: won.map(cardLabel)});
        }
    }
    return {
        at_ms: atMs,
        round: state.round,
        phase: typeof state.phase === "string" && /^[A-Z_]{1,24}$/.test(state.phase) ? state.phase : "UNKNOWN",
        score_a: Number.isInteger(state.teamScores?.a) ? state.teamScores.a : null,
        score_b: Number.isInteger(state.teamScores?.b) ? state.teamScores.b : null,
        turn: seat(state.turnPlayer),
        wish: Number.isInteger(state.call) && state.call >= 2 && state.call <= 14 ? state.call : null,
        dragon: state.phase === "DRAGON" ? seat(state.dragonWinner) : null,
        seats: Array.from(order.keys(), id => {
            const player = seatsInState.get(id);
            return {
                hand: Array.isArray(player.cards) ? player.cards.map(cardLabel) : null,
                rank: player.roundExit && Number.isInteger(player.roundRank) &&
                    player.roundRank >= 0 && player.roundRank < 4 ? player.roundRank + 1 : null,
                call: player.lati === true ? "grand" : player.sti === true ? "tichu" : null,
                passed: player.passed === true
            };
        }),
        plays: (state.complexes ?? [])
            .map(play => ({by: seat(play.playerIndex), cards: (play.cards ?? []).map(cardLabel)}))
            .filter(play => play.by !== null && play.cards.length),
        exchanges,
        captures
    };
}

function playbackCardState(state) {
    return {
        round: state.round,
        players: new Map(state.players.map(player => [player.index, {
            hand: new Map((player.cards ?? []).map(card => [card.id, cardLabel(card)])),
            sends: new Set(player.sends ?? []),
            received: new Set((player.receivedCard ?? []).map(card => card.id)),
            won: new Set((player.wins ?? []).map(card => card.id))
        }]))
    };
}

function convertReplay(detail, replayId) {
    if (!detail?.completed) throw new Error("완료된 리플레이만 가져올 수 있습니다.");
    if (String(detail.id) !== replayId || !detail.data?.initial || !Array.isArray(detail.data.frames)) {
        throw new Error("요청한 리플레이의 재생 데이터를 확인할 수 없습니다.");
    }
    const startValue = /^\d+$/.test(String(detail.startedAt)) ? Number(detail.startedAt) : detail.startedAt;
    const startedAt = new Date(startValue);
    if (!Number.isFinite(startedAt.getTime()) || startedAt.getUTCFullYear() < 2018) {
        throw new Error("리플레이 경기 날짜를 확인할 수 없습니다.");
    }
    let state = structuredClone(detail.data.initial);
    const sourceRoom = String(state.id ?? "");
    if (state.type !== "TICHU") throw new Error("일반 티츄 팀전의 리플레이만 가져올 수 있습니다.");

    const players = state.players?.map(player => ({
        account_id: String(player.id),
        name: player.name,
        team: player.team === 0 ? "A" : player.team === 1 ? "B" : null
    }));
    const roster = new Map((players ?? []).map(player => [player.account_id, player]));
    if (roster.size !== 4 || players.some(player => !player.team || !player.name ||
        !/^[1-9][0-9]{0,19}$/.test(player.account_id))) {
        throw new Error("티츄비 계정 네 명으로 구성된 두 팀을 확인할 수 없습니다.");
    }

    const facts = new Map();
    const frames = [];
    const playbackOrder = new Map(players.map((player, index) => [player.account_id, index]));
    let previous;
    function readFrame(atMs) {
        if (!Number.isInteger(state.round) || state.round < 1 || state.players?.length !== 4) {
            throw new Error("리플레이의 라운드 또는 참가자 기록이 빠졌습니다.");
        }
        if (!facts.has(state.round)) facts.set(state.round, {ranks: new Map(), calls: new Map()});
        const round = facts.get(state.round);
        for (const player of state.players) {
            const id = String(player.id);
            if (!roster.has(id) || player.team !== (roster.get(id).team === "A" ? 0 : 1)) {
                throw new Error("진행 중에 참가자 또는 팀 구성이 바뀐 경기는 가져올 수 없습니다.");
            }
            if (player.lati === true) round.calls.set(id, "grand");
            if (player.sti === true) round.calls.set(id, "tichu");
            if (player.roundExit && (player.roundRank === 0 || player.roundRank === 1)) {
                round.ranks.set(player.roundRank, id);
            }
        }
        frames.push(playbackFrame(state, atMs, playbackOrder, previous));
        previous = playbackCardState(state);
    }

    readFrame(0);
    for (const frame of detail.data.frames) {
        if (!Array.isArray(frame.d)) throw new Error("리플레이 프레임이 빠졌습니다.");
        for (const change of frame.d) state = applyReplayChange(state, change);
        readFrame(Number.isFinite(frame.t) ? Math.round(frame.t) : frames.at(-1).at_ms);
    }

    const score = state.teamScores;
    if (state.phase !== "END" || !score?.roundScores?.length ||
        !Number.isInteger(score.a) || !Number.isInteger(score.b)) {
        throw new Error("최종 점수가 포함된 완료 리플레이만 가져올 수 있습니다.");
    }
    const rounds = score.roundScores.map(row => {
        const result = facts.get(row.round);
        const hasOrder = result?.ranks.has(0) && result.ranks.has(1);
        return {
            number: row.round,
            first: hasOrder ? result.ranks.get(0) : null,
            second: hasOrder ? result.ranks.get(1) : null,
            calls: hasOrder ? Array.from(result.calls, ([account_id, kind]) => ({account_id, kind})) : [],
            score_a: row.a,
            score_b: row.b
        };
    });
    return {
        replay_id: replayId, started_at: startedAt.toISOString(), players, rounds, frames,
        source_room: sourceRoom,
        final_a: score.a, final_b: score.b
    };
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    let result;
    const path = /^\/replay\/game\/tichu\/([1-9][0-9]{0,19})\/?$/.exec(location.pathname);
    if (path) {
        window.addEventListener("tichu-manager:replay-response", event => {
            if (result) return;
            try {
                if (event.detail.error) throw new Error(event.detail.error);
                result = {replay: convertReplay(event.detail.data, path[1])};
            } catch (error) {
                result = {error: error.message};
            }
        });
        chrome.runtime.onMessage.addListener((message, sender, reply) => {
            if (message.type !== "read-replay" || sender.id !== chrome.runtime.id) return;
            if (!result) window.dispatchEvent(new Event("tichu-manager:request-replay-response"));
            reply(result ?? null);
        });
    }
}
