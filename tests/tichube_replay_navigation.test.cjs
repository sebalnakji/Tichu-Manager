const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const context = vm.createContext({});
for (const script of ['tichube-replay-turns.js', 'tichube-replay-navigation.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../static/js', script), 'utf8'), context);
}

function frame(phase, options = {}) {
    return {
        phase, round: 1, turn: 0, plays: [],
        seats: [0, 1, 2, 3].map(() => ({hand: null, passed: false})),
        ...options,
    };
}

function example() {
    const play = {by: 0, cards: ['별 2']};
    const pass = frame('PLAY', {turn: 2, plays: [play]});
    pass.seats[1].passed = true;
    const frames = [
        frame('LATI'), frame('LATI'),
        frame('LATI', {declaration: {call: 'grand', players: [0]}}),
        frame('EXCHANGE'), frame('EXCHANGE'), frame('EXCHANGE', {exchangeRecap: true}),
        frame('PLAY', {turn: 1, plays: [play]}), pass, pass,
        frame('PLAY', {plays: [play, {by: 2, cards: ['별 3']}], declaration: {call: 'tichu', players: [2]}}),
        frame('PLAY', {round: 2}), frame('END', {round: 2}),
    ];
    return context.buildReplayScenes(frames, context.getReplayTurnHistory(frames));
}

test('moves back and forward through the same replay scenes', () => {
    const {steps, actionsByRound} = context.replaySceneView(example(), null);
    assert.deepEqual(Array.from(steps, step => step.index), [0, 2, 3, 5, 6, 7, 9, 10, 11]);
    for (let i = 0; i < steps.length - 1; i++) {
        const previous = steps[i];
        const next = steps[context.replaySceneAfter(steps, previous.index)];
        assert.equal(steps[context.replaySceneAfter(steps, next.index - 1) - 1], previous);
    }
    const between = 8;
    assert.equal(steps[context.replaySceneAfter(steps, between)].index, 9);
    assert.equal(steps[context.replaySceneAfter(steps, between - 1) - 1].index, 7);
    assert.equal(actionsByRound.get(1)[2].actions[0].by, 1);
    assert.equal(actionsByRound.get(1)[2].actions[0].cards.length, 0);
    assert.equal(actionsByRound.has(2), false);
});

test('keeps only the fixed player actions and groups a declaration with its card play', () => {
    const {steps, actionsByRound} = context.replaySceneView(example(), 2);
    assert.deepEqual(Array.from(steps, step => step.index), [0, 3, 5, 6, 9, 10, 11]);
    const combined = actionsByRound.get(1)[0];
    assert.equal(combined.index, 9);
    assert.deepEqual(Array.from(combined.actions, action => action.by), [2, 2]);
    assert.equal(combined.actions[0].call, 'tichu');
    assert.equal(combined.actions[1].cards[0], '별 3');
});

test('a confirmed empty lead is a navigable scene without a new action', () => {
    const play = {by: 0, cards: ['별 2']};
    const frames = [frame('PLAY', {plays: [play]}), frame('PLAY', {leadStart: true}), frame('PLAY', {plays: [play]})];
    const scenes = context.buildReplayScenes(frames, context.getReplayTurnHistory(frames));
    assert.equal(scenes[1].stage, 'lead');
    assert.equal(scenes[1].actions.length, 0);
    assert.equal(scenes[2].index, 2);
});
