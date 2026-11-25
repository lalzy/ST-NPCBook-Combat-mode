/** Short end-of-combat note the user may add to the main chat. */
export function buildSummary(st) {
    const lines = [`[Combat result · ${st.title} · ${st.round} round${st.round === 1 ? '' : 's'}]`];
    for (const c of st.combatants) {
        const state = c.status === 'ok' ? 'standing' : c.status;
        lines.push(`${c.name}${c.id !== c.name.toLowerCase() ? ` (${c.id})` : ''}: ${state}, HP ${c.hp}/${c.maxHp}`);
    }
    const story = st.transcript.filter(t => t.who === 'narrator').slice(-3).map(t => t.text);
    if (story.length) lines.push(`What happened: ${story.join(' ')}`);
    return lines.join('\n');
}
