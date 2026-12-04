function flopUnits(amount) {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole + fraction.padEnd(18, '0'));
}
function flopText(units) {
  const digits = units.toString().padStart(19, '0');
  return (digits.slice(0, -18) + '.' + digits.slice(-18)).replace(/0+$/, '').replace(/\.$/, '');
}
function fundingProgress(address, payments, grant) {
  const payouts = payments?.filter(p => p.miner && p.miner !== address && flopUnits(p.amount) > 0n) ?? [];
  const afterGrant = payouts.filter(p => grant?.confirmedAt && p.settledAt > grant.confirmedAt);
  const spent = afterGrant.reduce((sum, p) => sum + flopUnits(p.amount), 0n);
  const uncertain = payouts.some(p => !p.settledAt ||
    ((!grant?.submittedAt || p.settledAt >= grant.submittedAt) &&
      (!grant?.confirmedAt || p.settledAt <= grant.confirmedAt)));
  return { payouts, afterGrant, spent, uncertain };
}
