import { formatRaw } from './chain.mjs';

export async function profilesAt(view, address) {
  const ids = await view.query.agentIdentity.agentsByOwner(address);
  return Promise.all(Array.from(ids, async id => {
    const agent = (await view.query.agentIdentity.agents(id)).unwrap();
    return { id: id.toHex(), did: agent.did.didString.toUtf8(), name: agent.name.toUtf8(), status: agent.status.type,
      stake: agent.stakedAmount == null ? null : formatRaw(agent.stakedAmount),
      verified: agent.verified?.isTrue ?? null };
  }));
}

export function registrationEvent(events, index, owner, name) {
  const applied = events.filter(r => r.phase.isApplyExtrinsic && r.phase.asApplyExtrinsic.toNumber() === index).map(r => r.event);
  if (applied.some(e => e.section === 'system' && e.method === 'ExtrinsicFailed')) return { failed: true };
  const registered = applied.find(e => e.section === 'agentIdentity' && e.method === 'AgentRegistered' &&
    e.data[1].eq(owner) && e.data[2].toUtf8() === name);
  if (!registered || !applied.some(e => e.section === 'system' && e.method === 'ExtrinsicSuccess')) return null;
  return { id: registered.data[0].toHex(), did: registered.data[3].toUtf8() };
}
