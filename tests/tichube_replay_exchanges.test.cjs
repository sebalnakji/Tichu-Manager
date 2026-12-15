const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../static/js/tichube-replay-exchanges.js"), "utf8");
const context = vm.createContext({});
vm.runInContext(script, context);
const prepare = context.prepareReplayExchangePlayback;
const nextFrame = (playback, index, player) =>
    context.nextReplayFrameIndex(playback.frames, index, playback.exchangeRecapsByRound, player);
const visible = (events, frame) => JSON.parse(JSON.stringify(context.visibleReplayExchanges(events, frame)));

const suits = ["별", "하트", "번개", "구름"];
const ranks = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const specials = ["개", "참새", "봉황", "용"];
const dealt = suits.map((suit, i) => [...ranks.map(rank => suit + " " + rank), specials[i]]);
const transfers = dealt.flatMap((hand, sender) =>
    [0, 1, 2, 3].filter(receiver => receiver !== sender).map((receiver, i) =>
        ({sender, receiver, card: hand[i]}))
);
const after = dealt.map((hand, seat) =>
    [...hand.slice(3), ...transfers.filter(event => event.receiver === seat).map(event => event.card)]
);

function frame(phase, hands, options = {}) {
    return {
        phase, round: 1, at_ms: 2000, seats: hands.map(hand => ({hand})),
        exchanges: [], plays: [], captures: [], ...options
    };
}

test("recovers all twelve transfers for a saved replay with only pre/post hands", () => {
    const result = prepare([frame("EXCHANGE", dealt), frame("PLAY", after, {turn: 2})]);
    assert.equal(result.frames.length, 3);
    assert.equal(result.exchangeRecapsByRound.get(1), 1);
    assert.equal(result.frames[1].exchangeRecap, true);
    assert.deepEqual(Array.from(result.frames[1].seats, seat => Array.from(seat.hand)), after);
    const events = result.exchangesByRound.get(1);
    assert.deepEqual(visible(events, 0), []);
    assert.deepEqual(visible(events, 1).map(({frame, ...transfer}) => transfer), transfers);
    assert.equal(visible(events, 2).length, 12);
    assert.equal(result.frames[2].turn, 2);
});

test("includes an exchange recorded with the first play and keeps earlier views unchanged", () => {
    const openingPlay = {by: 2, cards: [after[2].at(-1)]};
    const playingHands = after.map((hand, i) => i === 2 ? hand.slice(0, -1) : hand);
    const result = prepare([
        frame("LATI", dealt.map(hand => hand.slice(0, 8))),
        frame("EXCHANGE", dealt, {exchanges: [{...transfers[0], card: null}]}),
        frame("EXCHANGE", dealt.map((hand, i) => i === 0 ? hand.slice(1) : hand)),
        frame("PLAY", playingHands, {exchanges: [transfers[1]], plays: [openingPlay]}),
    ]);
    const events = result.exchangesByRound.get(1);
    assert.deepEqual(visible(events, 1), [{...transfers[0], card: null, frame: 1}]);
    assert.equal(visible(events, 2).length, 1);
    assert.equal(result.exchangeRecapsByRound.get(1), 3);
    assert.equal(visible(events, 3).length, 12);
    assert.equal(visible(events, 3)[0].card, transfers[0].card);
    assert.deepEqual(Array.from(result.frames[3].seats, seat => Array.from(seat.hand)), after);
    assert.deepEqual(result.frames[4].plays, [openingPlay]);
});

test("shows opening hands when the exchange identities are missing", () => {
    const result = prepare([frame("EXCHANGE", dealt.map(hand => hand.slice(3))), frame("PLAY", after)]);
    const recap = result.exchangeRecapsByRound.get(1);
    assert.equal(recap, 1);
    assert.deepEqual(Array.from(result.frames[recap].seats, seat => Array.from(seat.hand)), after);
    assert.deepEqual(visible(result.exchangesByRound.get(1), recap), []);
});

test("steps directly from the first hand to the exchange when nobody declares grand Tichu", () => {
    const opening = dealt.map(hand => hand.slice(0, 8));
    const result = prepare([
        frame("LATI", opening), frame("LATI", opening),
        frame("EXCHANGE", dealt), frame("EXCHANGE", dealt), frame("PLAY", after),
    ]);
    assert.equal(nextFrame(result, 0), 2);
    assert.equal(nextFrame(result, 2), 4);
    assert.equal(nextFrame(result, 4), 5);
    assert.ok(result.frames.every(entry => !entry.grandDeclarations));
});

test("stops on each distinct declaration, including one recorded with the first exchange", () => {
    const opening = dealt.map(hand => hand.slice(0, 8));
    const firstCall = frame("LATI", opening);
    firstCall.seats[0].call = "grand";
    const exchange = frame("EXCHANGE", dealt, {exchanges: [transfers[0]]});
    exchange.seats[0].call = exchange.seats[2].call = "grand";
    const result = prepare([
        frame("LATI", opening), firstCall, firstCall, exchange, frame("PLAY", after),
        frame("LATI", opening, {round: 2, seats: firstCall.seats}),
    ]);
    assert.equal(nextFrame(result, 0), 1);
    assert.deepEqual(Array.from(result.frames[1].grandDeclarations), [0]);
    assert.equal(result.frames[2].grandDeclarations, undefined);
    assert.equal(nextFrame(result, 1), 3);
    assert.equal(nextFrame(result, 0, 2), 3);
    assert.equal(nextFrame(result, 0, 1), 4);
    assert.deepEqual(Array.from(result.frames[3].grandDeclarations), [2]);
    assert.equal(result.frames[3].seats[2].hand.length, 8);
    assert.deepEqual(visible(result.exchangesByRound.get(1), 3), []);
    assert.equal(nextFrame(result, 3), 4);
    assert.equal(nextFrame(result, 4), 5);
    assert.equal(nextFrame(result, 5), 6);
    assert.deepEqual(Array.from(result.frames[7].grandDeclarations), [0]);
});

test("preserves known exchanges when an incomplete or inconsistent archive cannot establish ownership", () => {
    const partial = frame("EXCHANGE", [null, ...dealt.slice(1)], {exchanges: [transfers[0]]});
    const inconsistent = structuredClone(after);
    inconsistent[0][0] = inconsistent[1][0];
    const result = prepare([
        partial, frame("PLAY", after),
        frame("EXCHANGE", dealt, {round: 2}), frame("PLAY", inconsistent, {round: 2}),
        frame("EXCHANGE", dealt, {round: 3, exchanges: [transfers[0]]}), frame("PLAY", inconsistent, {round: 3}),
        frame("PLAY", after, {round: 4}),
    ]);
    assert.deepEqual(visible(result.exchangesByRound.get(1), 99), [{...transfers[0], frame: 0}]);
    assert.deepEqual(visible(result.exchangesByRound.get(2), 99), []);
    assert.deepEqual(visible(result.exchangesByRound.get(4), 99), []);
    assert.equal(result.exchangeRecapsByRound.has(2), false);
    const partialRecap = result.exchangeRecapsByRound.get(3);
    assert.deepEqual(Array.from(result.frames[partialRecap].seats, seat => seat.hand), [null, null, null, null]);
    assert.deepEqual(visible(result.exchangesByRound.get(3), partialRecap).map(event => event.card), [transfers[0].card]);
    assert.equal(result.exchangeRecapsByRound.has(4), false);
});
