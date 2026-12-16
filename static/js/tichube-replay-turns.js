const replayRanks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

function readReplayCard(label) {
    if (label === '참새') return {rank: 1, suit: null};
    const [first, face] = label.split(' ');
    const rank = replayRanks.indexOf(face ?? first);
    return rank === -1 ? null : {rank: rank + 2, suit: face ? first : null};
}

function replayRanksAreConsecutive(ranks) {
    return ranks.every((rank, i) => i === 0 || rank === ranks[i - 1] + 1);
}

function replayRankCombination(ranks) {
    const counts = new Map();
    for (const rank of ranks) counts.set(rank, (counts.get(rank) ?? 0) + 1);
    const sorted = [...counts.keys()].sort((a, b) => a - b);
    if (sorted.length === 1 && sorted[0] > 1) {
        if (ranks.length === 2) return '페어';
        if (ranks.length === 3) return '트리플';
    }
    if (ranks.length === 5 && sorted.length === 2 && sorted[0] > 1 &&
        [...counts.values()].every(count => count === 2 || count === 3)) return '풀하우스';
    if (!replayRanksAreConsecutive(sorted)) return null;
    if (ranks.length >= 5 && ranks.length === sorted.length) return '스트레이트 ' + ranks.length + '장';
    if (sorted.length >= 2 && sorted[0] > 1 && [...counts.values()].every(count => count === 2)) {
        return {2: '더블페어', 3: '트리플페어'}[sorted.length] ?? sorted.length + '연속 페어';
    }
    return null;
}

function replayPhoenixRank(cards) {
    if (cards.length < 2 || cards.filter(card => card === '봉황').length !== 1) return null;
    const ranks = cards.filter(card => card !== '봉황').map(card => readReplayCard(card)?.rank);
    if (ranks.includes(undefined)) return null;
    const candidates = replayRanks.map((_, i) => i + 2).filter(rank => replayRankCombination([...ranks, rank]));
    if (candidates.length === 1) return candidates[0];
    const ordered = candidates.filter(rank => {
        const values = cards.map(card => card === '봉황' ? rank : readReplayCard(card).rank);
        return values.every((value, i) => !i || value >= values[i - 1]) ||
            values.every((value, i) => !i || value <= values[i - 1]);
    });
    return ordered.length === 1 ? ordered[0] : null;
}

function getReplayCombination(cards) {
    if (!cards.length) return null;
    if (cards.length === 1) {
        if (cards[0] === '개') return '개';
        return ['봉황', '용'].includes(cards[0]) || readReplayCard(cards[0]) ? '싱글' : null;
    }

    const ordinary = cards.filter(card => card !== '봉황').map(readReplayCard);
    const phoenixCount = cards.length - ordinary.length;
    if (phoenixCount > 1 || ordinary.some(card => !card)) return null;
    const ranks = ordinary.map(card => card.rank).sort((a, b) => a - b);
    if (!phoenixCount) {
        if (ranks.length === 4 && ranks[0] > 1 && ranks.every(rank => rank === ranks[0])) return '포카드 폭탄';
        if (ranks.length >= 5 && ordinary[0].suit && ordinary.every(card => card.suit === ordinary[0].suit) &&
            replayRanksAreConsecutive(ranks)) return '스트레이트 폭탄 ' + ranks.length + '장';
        return replayRankCombination(ranks);
    }
    for (let rank = 2; rank <= 14; rank++) {
        const combination = replayRankCombination([...ranks, rank]);
        if (combination) return combination;
    }
    return null;
}

function replayNewPlays(previousPlays, plays) {
    const changedAt = plays.findIndex((play, index) => {
        const before = previousPlays[index];
        return !before || play.by !== before.by || play.cards.length !== before.cards.length ||
            play.cards.some((card, i) => card !== before.cards[i]);
    });
    return changedAt === -1 ? [] : plays.slice(changedAt);
}

function replayPassers(before, frame) {
    if (before?.phase !== 'PLAY' || frame.phase !== 'PLAY') return [];
    return frame.seats.flatMap((seat, i) => seat.passed && !before.seats[i].passed ? [i] : []);
}

function prepareReplayTrickFrames(recordedFrames) {
    const frames = [];
    recordedFrames.forEach((frame, index) => {
        const before = recordedFrames[index - 1];
        if (before?.round !== frame.round || before.phase !== 'PLAY' || frame.phase !== 'PLAY' || !before.plays.length) {
            frames.push(frame);
            return;
        }

        const opening = frame.plays[0];
        if (opening) {
            const table = new Set(before.plays.flatMap(play => play.cards));
            const collected = frame.captures.some(capture => [...table].every(card => capture.cards.includes(card)));
            if (!collected || frame.plays.some(play => play.cards.some(card => table.has(card)))) {
                frames.push(frame);
                return;
            }
        }

        const passers = replayPassers(before, frame);
        if (passers.length) {
            // Keep the cards from before the reset only while the recorded pass is shown.
            const seats = before.seats.map((seat, i) => passers.includes(i) ? {...seat, passed: true} : seat);
            frames.push({...before, at_ms: frame.at_ms, seats, captures: [], exchanges: [], closingPass: true});
        }

        if (!opening) {
            frames.push({...frame, leadStart: frame.turn !== null});
            return;
        }

        // Some snapshots contain both collection of the previous trick and the first new play.
        const seats = before.seats.map(seat => ({...seat, passed: false}));
        frames.push({...before, at_ms: frame.at_ms, seats, turn: opening.by, plays: [], captures: [], exchanges: [], leadStart: true});
        frames.push(passers.length ? {...frame, passesShown: true} : frame);
    });
    return frames;
}

function replayHandAfterPlay(frame, before, play, newPlays) {
    const remaining = frame.seats[play.by].hand;
    if (remaining && remaining.length + play.cards.length <= 14 &&
        play.cards.every(card => !remaining.includes(card))) {
        return remaining;
    }
    const hand = before?.seats[play.by].hand;
    return hand && newPlays.filter(item => item.by === play.by).length === 1 &&
        play.cards.every(card => hand.includes(card))
        ? hand.filter(card => !play.cards.includes(card)) : null;
}

function getReplayTurnHistory(frames) {
    let last = null;
    let byPlayer = [];
    return frames.map((frame, index) => {
        const prior = frames[index - 1];
        const before = prior?.round === frame.round &&
            (prior.phase === 'PLAY' || prior.phase === 'DRAGON') ? prior : null;
        if (!before) {
            last = null;
            byPlayer = [];
        }
        if (frame.phase !== 'PLAY' && frame.phase !== 'DRAGON') {
            return {previous: null, byPlayer: frame.phase === 'END' ? byPlayer : []};
        }

        const newPlays = replayNewPlays(before?.plays ?? [], frame.plays);
        const passes = frame.passesShown ? [] : replayPassers(before, frame);
        if (newPlays.length || passes.length) byPlayer = [...byPlayer];
        for (const by of passes) {
            byPlayer[by] = {by, cards: [], hand: before.seats[by].hand ?? frame.seats[by].hand};
        }
        const lastPlayByPlayer = new Map(newPlays.map(play => [play.by, play]));
        for (const [by, play] of lastPlayByPlayer) {
            byPlayer[by] = {by, cards: play.cards, hand: replayHandAfterPlay(frame, before, play, newPlays)};
        }
        const passer = passes.includes(before?.turn) ? before.turn : passes.length === 1 ? passes[0] : null;
        const actor = newPlays.at(-1)?.by ?? passer;
        if (actor !== null) last = byPlayer[actor];
        return {previous: last, byPlayer};
    });
}
