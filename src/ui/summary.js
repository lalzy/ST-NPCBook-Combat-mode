/** Short end-of-combat note the user may add to the main chat. */
export function buildSummary(st) {
    const lines = [`[Combat result · ${st.title} · ${st.round} round${st.round === 1 ? '' : 's'}]`];
    for (const c of st.combatants) {
        const state = c.status === 'ok' ? 'standing' : c.status;
        lines.push(`${c.name}${c.id !== c.name.toLowerCase() ? ` (${c.id})` : ''}: ${state}, HP ${c.hp}/${c.maxHp}`);
    }
    const f = st.finale?.status === 'done' ? st.finale : null;
    if (f?.narration) lines.push(`How it ended: ${f.narration}`);
    if (f?.recap) lines.push(`What happened: ${f.recap}`);
    else {
        const story = st.transcript.filter(t => t.who === 'narrator').slice(-3).map(t => t.text);
        if (story.length) lines.push(`What happened: ${story.join(' ')}`);
        // no closing narration: at least the final turn's results, so the deciding blow isn't lost
        if (!f?.narration) {
            const final = (st.finaleTurn?.length ? st.finaleTurn : st.turnLog).filter(l => !/^Combat (begins|over)/.test(l));
            if (final.length) lines.push(`Final turn: ${final.join(' · ')}`);
        }
    }
    return lines.join('\n');
}
