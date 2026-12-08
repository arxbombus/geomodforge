import {
  type bindingGroup,
  treasuryAccount,
  type workerLedgerMapping,
} from "@geomodforge/contracts";

export function emitWorkerLedger(
  mapping: workerLedgerMapping,
  slots: bindingGroup["symbolSlots"]["worker"],
) {
  const symbols = Object.fromEntries(
    Object.entries(mapping.slots).map(([name, slot]) => {
      const symbol = slots?.[slot];
      if (!symbol) throw new Error(`Missing worker ledger symbol: ${slot}`);
      return [name, symbol];
    }),
  );
  const { fields, values } = mapping;
  const access = (record: string, key: string) => `${record}[${JSON.stringify(key)}]`;
  const optional = (record: string, key: string) => `${record}?.[${JSON.stringify(key)}]`;
  const project = (record: string, keys: Readonly<Record<string, string>>) =>
    Object.entries(keys).map(([key, nativeKey]) => `${key}:${access(record, nativeKey)}`);
  const translated = (record: string, key: string, names: Readonly<Record<string, string>>) =>
    `${Object.entries(names)
      .map(
        ([name, native]) =>
          `${access(record, key)}===${JSON.stringify(native)}?${JSON.stringify(name)}:`,
      )
      .join("")}undefined`;

  const { normal, ownerType, kind, ...accountFields } = fields.account;
  const { refs: refsField, entries: entriesField, ...transactionFields } = fields.transaction;
  const account = `a=>a&&({
    ${project("a", accountFields).join(",")},
    normal:${translated("a", normal, { [treasuryAccount.normal.debit]: values.debit, [treasuryAccount.normal.credit]: values.credit })},
    ownerType:${translated("a", ownerType, { [treasuryAccount.ownerType.sovereign]: values.owner })},
    kind:${translated("a", kind, {
      [treasuryAccount.kind.cash]: values.cash,
      [treasuryAccount.kind.revenue]: values.revenue,
      [treasuryAccount.kind.funding]: values.funding,
    })}
  })`;
  const simulation = fields.simulation;
  const refs = (record: string) => `{${project(record, fields.refs).join(",")}}`;
  const post = fields.posting;
  return `(()=> {
    const account = ${account};
    return {
      currentPlayer(sim) {
        const player = ${symbols.currentPlayer}(sim);
        return player && { ${project("player", fields.player).join(",")}, handle: player };
      },
      sovereignAccounts(sim, player) {
        const sovereign = ${symbols.sovereignAccounts}(sim, player.handle);
        return sovereign && { ${project("sovereign", fields.sovereign).join(",")} };
      },
      lookupAccount: (sim, player, id) => account(${symbols.lookupAccount}(sim, player.handle, id)),
      revenueAccount: (sim, player, purpose) =>
        account(${symbols.revenueAccount}(sim, player.handle, ${JSON.stringify(values.budgetKind)}, purpose)),
      cashBalance: (sim, player) => ${symbols.cashBalance}(sim, player.handle),
      fundingBalance: (sim, player) => ${symbols.fundingBalance}(sim, player.handle),
      toUnits: ${symbols.toUnits},
      fromUnits: ${symbols.fromUnits},
      withinBounds: ${symbols.withinBounds},
      sequence: sim => ${optional(optional("sim", simulation.finance), simulation.sequence)},
      hasRulesMembership(sim, modId) {
        const markers = ${optional(optional("sim", simulation.campaignIntegrity), simulation.usedCheatIds)};
        return Array.isArray(markers) && markers.includes(${JSON.stringify(values.membershipPrefix)}+modId);
      },
      postCredit(sim, player, amount, attribution) {
        const reply = ${symbols.postCredit}(sim, player.handle, amount, {
          [${JSON.stringify(post.kind)}]: attribution.kind,
          [${JSON.stringify(post.purposeId)}]: attribution.purposeId,
          [${JSON.stringify(post.refs)}]: {
            [${JSON.stringify(fields.refs.modId)}]: attribution.refs.modId,
            [${JSON.stringify(fields.refs.requestId)}]: attribution.refs.requestId
          }
        });
        const tx = ${access("reply", fields.receipt.transaction)};
        const entries = ${optional("tx", entriesField)};
        const refs = ${optional("tx", refsField)};
        return {
          ok: ${access("reply", fields.receipt.ok)},
          amountBn: ${access("reply", fields.receipt.amountBn)},
          transaction: tx && {
            ${project("tx", transactionFields).join(",")},
            refs: refs && ${refs("refs")},
            entries: Array.isArray(entries) ? entries.map(entry => entry && ({
              ${project("entry", fields.entry).join(",")}
            })) : entries
          }
        };
      }
    };
  })()`;
}
