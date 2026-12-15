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

function prepareReplayExchangePlayback(recordedFrames) {
    const frames = [];
    const exchangesByRound = new Map();
    const exchangeRecapsByRound = new Map();
    let round, preparation, before, started, events;
    for (const frame of recordedFrames) {
        if (frame.round !== round) {
            round = frame.round;
            preparation = null;
            before = null;
            started = false;
            events = [];
            exchangesByRound.set(round, events);
        }
        const preparing = frame.phase === "LATI" || frame.phase === "EXCHANGE";
        const opening = frame.phase === "PLAY" && !started;
        if (preparing || opening) {
            for (const event of frame.exchanges) {
                events.push({...event, card: event.card === "카드" ? null : event.card, frame: frames.length});
            }
        }
        if (preparing) {
            preparation = frame;
            before ??= replayCardOwners(frame.seats.map(seat => seat.hand));
        } else if (opening) {
            started = true;
            if (preparation) {
                const openingHands = replayOpeningHands(frame);
                const inferred = inferReplayExchanges(before, openingHands?.owners, events);
                for (const event of inferred) events.push({...event, frame: frames.length});
                // A replay can record the last exchange and first play together.
                if (openingHands || events.length) {
                    const seats = preparation.seats.map((seat, i) => ({...seat, hand: openingHands?.hands[i] ?? null}));
                    exchangeRecapsByRound.set(round, frames.length);
                    frames.push({...preparation, at_ms: frame.at_ms, seats, exchangeRecap: true, captures: []});
                }
            }
        }
        frames.push(frame);
    }
    return {frames, exchangesByRound, exchangeRecapsByRound};
}
