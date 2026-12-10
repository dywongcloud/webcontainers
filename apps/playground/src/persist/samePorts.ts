/**
 * Identity-preserving answer for the 1 Hz active-server poll.
 *
 * listActiveServers() mints a FRESH array on every reply, so setServers(resp.ports) used to
 * publish a new state object once a second even when no port had changed; every consumer of
 * `servers` then re-rendered. React bails out of a state update when the updater returns the
 * same value (Object.is), so an unchanged reply returns the previous array by identity.
 */
export function samePorts(previous: readonly number[], next: readonly number[]): readonly number[] {
	if (previous === next) return previous;
	if (previous.length !== next.length) return next;
	for (let i = 0; i < previous.length; i++) {
		if (previous[i] !== next[i]) return next;
	}
	return previous;
}
