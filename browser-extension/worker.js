const TICHUBE = "https://tichu.be";
const managerHost = "https://agreed-sandie-sebalnakji-c5f65f99.koyeb.app";
const pendingRooms = new Set();

function managerOrigin(sender) {
    if (!sender.url || sender.frameId !== 0) return null;
    const url = new URL(sender.url);
    return url.pathname === "/settings" && (
        url.origin === managerHost ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
    ) ? url.origin : null;
}

function gameRoom(sender) {
    if (!sender.url || sender.frameId !== 0 || new URL(sender.url).origin !== TICHUBE) return null;
    const url = new URL(sender.tab?.url ?? sender.url);
    return url.origin === TICHUBE ? /^\/tichu\/([1-9][0-9]{0,19})\/?$/.exec(url.pathname)?.[1] : null;
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function inBackgroundTab(url, callback) {
    const tab = await chrome.tabs.create({url, active: false});
    try {
        return await callback(tab.id);
    } finally {
        await chrome.tabs.remove(tab.id).catch(() => {});
    }
}

async function waitForMessage(tabId, message, timeout) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        const response = await chrome.tabs.sendMessage(tabId, message).catch(() => null);
        if (response) return response;
        await delay(300);
    }
    return null;
}

async function readReplay(id) {
    return inBackgroundTab(TICHUBE + "/replay/game/tichu/" + id, async tabId =>
        await waitForMessage(tabId, {type: "read-replay"}, 25_000) ??
        {error: "티츄비 리플레이를 읽지 못했습니다. 같은 브라우저의 티츄비 로그인과 리플레이 조회 가능 여부를 확인해 주세요."}
    );
}

async function readReplayList(timeout = 20_000) {
    return inBackgroundTab(TICHUBE + "/replay", async tabId =>
        await waitForMessage(tabId, {type: "read-replay-list"}, timeout) ??
        {error: "티츄비 리플레이 목록을 읽지 못했습니다. 같은 브라우저에서 티츄비에 로그인해 주세요."}
    );
}

function recentCandidates(entries, finishedAt) {
    return entries.filter(item => item.finished_at !== null &&
        item.finished_at >= finishedAt - 15_000 && item.finished_at <= finishedAt + 90_000
    ).sort((a, b) => b.finished_at - a.finished_at);
}

function sameFinishedGame(replay, room, score) {
    return replay.source_room === room &&
        (!score || (replay.final_a === score[0] && replay.final_b === score[1]));
}

async function autoSave(room, score) {
    if (pendingRooms.has(room)) return;
    pendingRooms.add(room);
    const finishedAt = Date.now();
    try {
        const {tichubeAutoOrigin: origin} = await chrome.storage.local.get("tichubeAutoOrigin");
        if (!origin) return;

        const checked = new Set();
        let lastError;
        for (const wait of [800, 2400, 5000, 10000, 14000]) {
            await delay(wait);
            const list = await readReplayList(6500);
            if (list.error) { lastError = list.error; continue; }
            for (const item of recentCandidates(list.entries, finishedAt)) {
                if (checked.has(item.id)) continue;
                const {replay, error} = await readReplay(item.id);
                if (error) { lastError = error; continue; }
                checked.add(item.id);
                if (!sameFinishedGame(replay, room, score)) continue;

                const current = await chrome.storage.local.get("tichubeAutoOrigin");
                if (current.tichubeAutoOrigin !== origin) return;
                const result = await inBackgroundTab(origin + "/settings?autoReplay=1", async tabId =>
                    await waitForMessage(tabId, {type: "save-auto-replay", replay}, 12_000) ??
                    {error: "매니저에 자동 저장 요청을 전달하지 못했습니다."}
                );
                await chrome.storage.local.set({tichubeAutoResult: {id: item.id, ...result}});
                return;
            }
        }
        await chrome.storage.local.set({tichubeAutoResult: {
            error: lastError || "방금 끝난 판과 일치하는 리플레이를 찾지 못했습니다."
        }});
    } finally {
        pendingRooms.delete(room);
    }
}

async function setting(origin, message) {
    if (message.type === "set-replay-auto") {
        await chrome.storage.local.set({tichubeAutoOrigin: message.enabled === true ? origin : null});
    }
    const {tichubeAutoOrigin, tichubeAutoResult} = await chrome.storage.local.get([
        "tichubeAutoOrigin", "tichubeAutoResult"
    ]);
    return {enabled: tichubeAutoOrigin === origin, last_result: tichubeAutoOrigin === origin ? tichubeAutoResult : null};
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, reply) => {
        if (message.type === "tichube-game-ended") {
            const room = gameRoom(sender);
            const score = Array.isArray(message.score) && message.score.length === 2 &&
                message.score.every(Number.isSafeInteger) ? message.score : null;
            if (room) autoSave(room, score).catch(() => {
                chrome.storage.local.set({tichubeAutoResult: {error: "경기 종료 후 리플레이를 저장하지 못했습니다."}}).catch(() => {});
            });
            return;
        }
        const origin = managerOrigin(sender);
        if (!origin) return;

        let work;
        if (message.type === "import-tichube-replay" && typeof message.id === "string" &&
            /^[1-9][0-9]{0,19}$/.test(message.id)) {
            work = readReplay(message.id);
        } else if (message.type === "list-tichube-replays") {
            work = readReplayList();
        } else if (["get-replay-auto", "set-replay-auto"].includes(message.type)) {
            work = setting(origin, message);
        }
        if (!work) return;
        work.then(reply).catch(() => reply({error: "브라우저 확장의 리플레이 작업을 완료하지 못했습니다."}));
        return true;
    });
}
