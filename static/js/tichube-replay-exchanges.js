function replayCardOwners(hands) {
    if (hands.length !== 4 || hands.some(hand => hand?.length !== 14)) return null;
    const owners = new Map();
    for (const [seat, hand] of hands.entries()) {
        for (const card of hand) {
            if (!card || card === "카드" || owners.has(card)) return null;
            owners.set(card, seat);
        }
    }
    return owners;
}

function replayOpeningHands(frame) {
    if (frame.captures.length || frame.seats.some(seat => !seat.hand)) return null;
    const hands = frame.seats.map(seat => [...seat.hand]);
    for (const play of frame.plays) hands[play.by].push(...play.cards);
    const owners = replayCardOwners(hands);
    return owners ? {hands, owners} : null;
}

function inferReplayExchanges(before, after, recorded) {
    if (!before || !after || [...before.keys()].some(card => !after.has(card))) return [];

    const transfers = new Map();
    for (const [card, sender] of before) {
        const receiver = after.get(card);
        if (sender === receiver) continue;
        const pair = sender + ":" + receiver;
        if (transfers.has(pair)) return [];
        transfers.set(pair, {sender, receiver, card});
    }
    if (recorded.some(event => event.card &&
        transfers.get(event.sender + ":" + event.receiver)?.card !== event.card)) return [];
    return [...transfers.values()];
}

function visibleReplayExchanges(events, frameIndex) {
    const pairs = new Map();
    for (const event of events) {
        if (event.frame > frameIndex) break;
        const pair = event.sender + ":" + event.receiver;
        if (event.card || !pairs.has(pair)) pairs.set(pair, event);
    }
    return [...pairs.values()];
}

function replayHandsBeforeExchange(opening, events) {
    if (!opening || events.length !== 12 || new Set(events.map(event => event.card)).size !== 12 ||
        events.some(event => event.sender === event.receiver || opening.owners.get(event.card) !== event.receiver)) return null;
    const moved = new Map(events.map(event => [event.card, event.sender]));
    const hands = [[], [], [], []];
    for (const [card, owner] of opening.owners) hands[moved.get(card) ?? owner].push(card);
    return replayCardOwners(hands) ? hands : null;
}

function replayDeclaration(frame, player) {
    const declaration = frame.declaration;
    if (!declaration || player === null) return declaration;
    return declaration.players.includes(player) ? {...declaration, players: [player]} : undefined;
}

function nextReplayFrameIndex(frames, index, exchangeRecapsByRound, player = null) {
    const frame = frames[index];
    if (frame.phase === "LATI") {
        for (let i = index + 1; i < frames.length; i++) {
            const next = frames[i];
            if (next.round !== frame.round || next.phase !== "LATI" || replayDeclaration(next, player)) return i;
        }
    }
    const recap = exchangeRecapsByRound.get(frame.round) ?? index;
    return frame.phase === "EXCHANGE" && recap > index ? recap : index + 1;
}

function prepareReplayExchangePlayback(recordedFrames) {
    const frames = [];
    const exchangesByRound = new Map();
    const exchangeBeforeByRound = new Map();
    const exchangeRecapsByRound = new Map();
    let round, preparation, before, started, events, grandCalled, tichuCalled;
    for (const frame of recordedFrames) {
        const continuesRound = frame.round === round;
        if (!continuesRound) {
            round = frame.round;
            preparation = null;
            before = null;
            started = false;
            events = [];
            grandCalled = new Set();
            tichuCalled = new Set();
            exchangesByRound.set(round, events);
        }
        const preparing = frame.phase === "LATI" || frame.phase === "EXCHANGE";
        const opening = frame.phase === "PLAY" && !started;
        const leavingLati = preparation?.phase === "LATI" && (frame.phase === "EXCHANGE" || opening);
        const grandDeclarations = frame.phase === "LATI" || leavingLati
            ? frame.seats.flatMap((seat, i) => seat.call === "grand" && !grandCalled.has(i) ? [i] : [])
            : [];
        for (const by of grandDeclarations) grandCalled.add(by);
        // The last declaration and the phase change can share one snapshot.
        if (leavingLati && grandDeclarations.length) {
            const seats = preparation.seats.map((seat, i) => grandCalled.has(i) ? {...seat, call: "grand"} : seat);
            const declaration = {call: "grand", players: grandDeclarations};
            frames.push({...preparation, at_ms: frame.at_ms, seats, declaration});
        }
        if (preparing || opening) {
            for (const event of frame.exchanges) {
                events.push({...event, card: event.card === "카드" ? null : event.card, frame: frames.length});
            }
        }
        if (preparing) {
            preparation = frame;
            if (frame.phase === "EXCHANGE" && !exchangeBeforeByRound.has(round)) exchangeBeforeByRound.set(round, frame);
            before ??= replayCardOwners(frame.seats.map(seat => seat.hand));
        } else if (opening) {
            started = true;
            if (preparation) {
                const openingHands = replayOpeningHands(frame);
                const inferred = inferReplayExchanges(before, openingHands?.owners, events);
                for (const event of inferred) events.push({...event, frame: frames.length});
                const beforeHands = replayHandsBeforeExchange(openingHands, visibleReplayExchanges(events, frames.length));
                if (beforeHands) {
                    const snapshot = exchangeBeforeByRound.get(round) ?? preparation;
                    const seats = snapshot.seats.map((seat, i) => ({...seat, hand: beforeHands[i]}));
                    exchangeBeforeByRound.set(round, {...snapshot, seats});
                }
                // A replay can record the last exchange and first play together.
                if (openingHands || events.length) {
                    const seats = preparation.seats.map((seat, i) => ({...seat, hand: openingHands?.hands[i] ?? null}));
                    exchangeRecapsByRound.set(round, frames.length);
                    frames.push({...preparation, phase: "EXCHANGE", at_ms: frame.at_ms, seats, exchangeRecap: true, captures: []});
                }
            }
        }
        let declaration;
        if (frame.phase === "LATI" && grandDeclarations.length) {
            declaration = {call: "grand", players: grandDeclarations};
        }
        if (frame.phase === "PLAY" || frame.phase === "DRAGON") {
            const callers = frame.seats.flatMap((seat, i) => seat.call === "tichu" && !tichuCalled.has(i) ? [i] : []);
            for (const by of callers) tichuCalled.add(by);
            // A partial replay can start with a declaration already in effect.
            if (continuesRound && callers.length) declaration = {call: "tichu", players: callers};
        }
        frames.push(declaration ? {...frame, declaration} : frame);
    }
    return {frames, exchangesByRound, exchangeBeforeByRound, exchangeRecapsByRound};
}
