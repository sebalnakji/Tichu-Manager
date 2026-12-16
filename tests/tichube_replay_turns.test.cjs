const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../static/js/tichube-replay-turns.js"), "utf8");
const context = vm.createContext({});
vm.runInContext(script, context);
const combination = context.getReplayCombination;
const turnHistory = frames => JSON.parse(JSON.stringify(context.getReplayTurnHistory(frames)));
const previousTurns = frames => turnHistory(frames).map(frame => frame.previous);

test("labels regular combinations and growing consecutive pairs", () => {
    const pairRun = count => Array.from({length: count}, (_, i) =>
        ["별 " + (i + 2), "하트 " + (i + 2)]).flat();
    assert.equal(combination(["하트 A"]), "싱글");
    assert.equal(combination(["개"]), "개");
    assert.equal(combination(["참새"]), "싱글");
    assert.equal(combination(pairRun(1)), "페어");
    assert.equal(combination(["별 5", "하트 5", "번개 5"]), "트리플");
    assert.equal(combination(["별 Q", "하트 K", "별 K", "번개 Q", "번개 K"]), "풀하우스");
    assert.equal(combination(pairRun(2)), "더블페어");
    assert.equal(combination(pairRun(3)), "트리플페어");
    assert.equal(combination(pairRun(4)), "4연속 페어");
    assert.equal(combination(pairRun(7)), "7연속 페어");
    assert.equal(combination(["참새", "별 2", "별 3", "별 4", "별 5"]), "스트레이트 5장");
    assert.equal(combination(["별 2", "하트 2", "별 4", "하트 4"]), null);
});

test("labels both bombs and uses the phoenix only for ordinary combinations", () => {
    assert.equal(combination(["별 7", "하트 7", "번개 7", "구름 7"]), "포카드 폭탄");
    assert.equal(combination(["별 6", "별 7", "별 8", "별 9", "별 10"]), "스트레이트 폭탄 5장");
    assert.equal(combination(["별 6", "별 7", "봉황", "별 9", "별 10"]), "스트레이트 5장");
    assert.equal(combination(["별 7", "하트 7", "번개 7", "봉황"]), null);
    assert.equal(combination(["별 4", "하트 4", "별 5", "봉황"]), "더블페어");
    assert.equal(combination(["별 5", "하트 5", "별 6", "하트 6", "봉황"]), "풀하우스");
    assert.equal(combination(["용", "봉황"]), null);
});

const play = {by: 0, cards: ["별 2", "하트 2"]};
const bomb = {by: 3, cards: ["별 4", "하트 4", "번개 4", "구름 4"]};

function frame(hands, options = {}) {
    return {
        phase: "PLAY", round: 1, turn: 0, plays: [], captures: [], exchanges: [],
        seats: hands.map(hand => ({hand, passed: false})), ...options,
    };
}

test("places the Phoenix at the missing rank or retains the recorded placement when ambiguous", () => {
    const rank = context.replayPhoenixRank;
    assert.equal(rank(["봉황", "별 4", "구름 5", "하트 7", "번개 8"]), 6);
    assert.equal(rank(["별 7", "봉황", "구름 7"]), 7);
    assert.equal(rank(["별 4", "구름 5", "하트 6", "번개 7", "봉황"]), 8);
    assert.equal(rank(["별 4", "하트 6", "구름 5", "봉황", "번개 7"]), null);
    assert.equal(rank(["봉황"]), null);
});

test("keeps the recorded closing pass, empty lead and opening play in order", () => {
    const hands = [["별 A"], ["하트 A"], ["구름 A"], ["번개 A"]];
    const before = frame(hands, {at_ms: 100, turn: 2, plays: [play]});
    const cleared = frame(hands, {at_ms: 200, turn: 0, captures: [{by: 0, cards: play.cards}]});
    cleared.seats[2].passed = true;
    const newPlay = {by: 0, cards: ["별 A"]};
    const openings = [frame(hands, {at_ms: 300, turn: 1, plays: [newPlay]}),
        {...cleared, turn: 1, plays: [newPlay]}];
    for (const [i, opening] of openings.entries()) {
        const raw = i === 0 ? [before, cleared, opening] : [before, opening];
        const stages = context.prepareReplayTrickFrames(raw);
        assert.equal(stages.length, 4);
        assert.equal(stages[1].closingPass, true);
        assert.deepEqual(stages[1].plays, [play]);
        assert.equal(stages[2].leadStart, true);
        assert.equal(stages[2].turn, 0);
        assert.equal(stages[2].plays.length, 0);
        assert.deepEqual(stages[3].plays, [newPlay]);
        const history = turnHistory(stages);
        assert.equal(history[1].previous.by, 2);
        assert.equal(history[1].previous.cards.length, 0);
        assert.equal(history[3].previous.by, 0);
        assert.equal(raw[0].seats[2].passed, false);
    }
});

test("keeps the previous actor's remaining hand through playback and clears it in the next round", () => {
    const original = [play.cards.concat("구름 Q"), ["별 3"], ["번개 7"], bomb.cards.concat("용")];
    const remaining = [["구름 Q"], ...original.slice(1)];
    const pass = frame(remaining, {turn: 2, plays: [play]});
    pass.seats[1].passed = true;
    const afterBomb = frame([...remaining.slice(0, 3), ["용"]], {turn: 0, plays: [play, bomb]});
    const turns = previousTurns([
        frame(original),
        frame(remaining, {turn: 1, plays: [play]}),
        frame(remaining, {turn: 1, plays: [play]}),
        pass,
        afterBomb,
        frame([...remaining.slice(0, 3), ["용"]]),
        frame(original, {round: 2}),
    ]);
    assert.equal(turns[0], null);
    assert.deepEqual(turns[1], {by: 0, cards: play.cards, hand: ["구름 Q"]});
    assert.deepEqual(turns[2], turns[1]);
    assert.deepEqual(turns[3], {by: 1, cards: [], hand: ["별 3"]});
    assert.deepEqual(turns[4], {by: 3, cards: bomb.cards, hand: ["용"]});
    assert.deepEqual(turns[5], turns[4]);
    assert.equal(turns[6], null);
});

test("subtracts the exact cards from the starting hand when the remaining hand was not saved", () => {
    const original = [play.cards.concat("구름 2"), [], [], []];
    const missing = [null, [], [], []];
    assert.deepEqual(previousTurns([frame(original), frame(missing, {turn: 1, plays: [play]})])[1],
        {by: 0, cards: play.cards, hand: ["구름 2"]});
    assert.deepEqual(previousTurns([frame([play.cards, [], [], []]), frame(missing, {plays: [play]})])[1],
        {by: 0, cards: play.cards, hand: []});
    assert.deepEqual(previousTurns([frame(missing, {turn: 1, plays: [play]})])[0],
        {by: 0, cards: play.cards, hand: null});
});

test("keeps each player's own play or pass across other actions and resets at the next round", () => {
    const afterBoth = [["구름 Q"], ["별 3"], [], ["용"]];
    const passing = frame(afterBoth, {turn: 2, plays: [play, bomb]});
    passing.seats[1].passed = true;
    const turns = turnHistory([
        frame(afterBoth, {turn: 1, plays: [play, bomb]}),
        passing,
        frame(afterBoth, {round: 2, turn: 1}),
    ]);
    assert.deepEqual(turns[0].byPlayer[0], {by: 0, cards: play.cards, hand: ["구름 Q"]});
    assert.deepEqual(turns[1].byPlayer[0], turns[0].byPlayer[0]);
    assert.deepEqual(turns[1].byPlayer[3], {by: 3, cards: bomb.cards, hand: ["용"]});
    assert.deepEqual(turns[1].byPlayer[1], {by: 1, cards: [], hand: ["별 3"]});
    assert.equal(turns[1].byPlayer[2], null);
    assert.deepEqual(turns[2].byPlayer, []);
});
