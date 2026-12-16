function buildReplayScenes(frames, turnHistory) {
    const scenes = [];
    frames.forEach((frame, index) => {
        const previous = frames[index - 1];
        const newRound = previous?.round !== frame.round;
        const previousActions = newRound ? [] : turnHistory[index - 1].byPlayer;
        const actions = turnHistory[index].byPlayer.filter((action, by) => action && action !== previousActions[by]);
        if (frame.declaration) {
            actions.unshift(...frame.declaration.players.map(by => ({by, call: frame.declaration.call})));
        }
        let stage;
        if (frame.exchangeRecap) stage = 'exchangeRecap';
        else if (frame.leadStart) stage = 'lead';
        else if (newRound || previous.phase !== frame.phase) stage = frame.phase;
        else if (index === frames.length - 1) stage = 'last';
        if (stage || actions.length) scenes.push({index, round: frame.round, stage, actions});
    });
    return scenes;
}

function replaySceneView(scenes, player) {
    const steps = [];
    const actionsByRound = new Map();
    for (const scene of scenes) {
        const actions = player === null ? scene.actions : scene.actions.filter(action => action.by === player);
        if (!scene.stage && !actions.length) continue;
        const step = {...scene, actions};
        steps.push(step);
        if (actions.length) {
            if (!actionsByRound.has(scene.round)) actionsByRound.set(scene.round, []);
            actionsByRound.get(scene.round).push(step);
        }
    }
    return {steps, actionsByRound};
}

// The scrubber can land between two scenes. Find the first scene after that frame.
function replaySceneAfter(scenes, index) {
    let lower = 0;
    let upper = scenes.length;
    while (lower < upper) {
        const middle = Math.floor((lower + upper) / 2);
        if (scenes[middle].index <= index) lower = middle + 1;
        else upper = middle;
    }
    return lower;
}
