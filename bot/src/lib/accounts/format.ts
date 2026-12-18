import { CASH_BANK, formatMinorUnits, type Coverage } from 'shared';
import type { MemberAccount } from '../memberAccounts';

const BANK_NAMES: Record<string, string> = {
  seb: 'SEB',
  revolut: 'Revolut',
  monobank: 'monobank',
  swedbank: 'Swedbank',
  privatbank: 'PrivatBank',
  cash: 'Cash',
};

// Telegram HTML needs only these three characters escaped. Everything dynamic
// that goes into a formatted message passes through here.
export const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const bold = (value: string): string => `<b>${escapeHtml(value)}</b>`;
export const code = (value: string): string =>
  `<code>${escapeHtml(value)}</code>`;

export const bankName = (bank: string): string => BANK_NAMES[bank] ?? bank;

// Only the last 4 characters: enough to tell accounts apart, not enough to
// leave a full IBAN sitting in the chat.
export const maskIban = (iban: string): string => `…${iban.slice(-4)}`;

export const isCash = (account: { bank: string }): boolean =>
  account.bank === CASH_BANK;

export const formatBalance = (account: MemberAccount): string =>
  `Balance ${code(`${formatMinorUnits(account.balanceMinorUnits, account.currency)} ${account.currency}`)} as of ${code(account.balanceAsOf)}${
    account.balanceReconciled ? '' : ' (not reconciled)'
  }`;

// What tells two accounts of the same name apart: the last 4 characters of the
// IBAN, or of the account id for cash (which has no IBAN).
export const accountRef = (account: MemberAccount): string =>
  isCash(account) ? `…${account.id.slice(-4)}` : maskIban(account.iban);

export const accountLabel = (account: MemberAccount): string =>
  `${account.displayName} (${isCash(account) ? 'cash ' : ''}${accountRef(account)})`;

export interface AccountSummary {
  account: MemberAccount;
  // null when the account has no history that connects to its opening balance,
  // or when coverage could not be read.
  reconciledUpTo: string | null;
}

// Telegram refuses messages over 4096 characters. These caps keep the worst
// case (60-character names, every line at full length) well under that.
export const MAX_LISTED_ACCOUNTS = 20;
export const MAX_LISTED_PERIODS = 30;
export const MAX_LISTED_PROBLEMS = 15;

const omitted = (shown: number, total: number, which = 'more'): string[] =>
  total > shown ? [`…and ${total - shown} ${which} not shown`] : [];

export function formatAccountList(all: AccountSummary[]): string {
  if (all.length === 0) {
    return 'You have no accounts yet. Create one with /newaccount.';
  }
  const summaries = all.slice(0, MAX_LISTED_ACCOUNTS);
  const blocks = summaries.map(({ account, reconciledUpTo }, index) =>
    [
      `${bold(`${index + 1}. ${account.displayName}`)} (${escapeHtml(account.role)})`,
      [
        escapeHtml(bankName(account.bank)),
        code(accountRef(account)),
        escapeHtml(account.currency),
      ].join(' · '),
      formatBalance(account),
      // Cash has no statements to reconcile against.
      ...(isCash(account)
        ? []
        : [
            reconciledUpTo
              ? `Reconciled up to ${code(reconciledUpTo)}`
              : 'Not reconciled yet',
          ]),
    ].join('\n'),
  );
  return [
    bold('Your accounts'),
    ...blocks,
    ...omitted(summaries.length, all.length),
  ].join('\n\n');
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const span = (from: string | null, to: string | null): string =>
  from && to ? code(from === to ? from : `${from} to ${to}`) : 'no dates';

export function formatCoverage(
  account: MemberAccount,
  coverage: Coverage,
): string {
  const lines = [
    `Coverage of ${bold(account.displayName)} (${code(maskIban(account.iban))})`,
  ];

  if (coverage.reconciledUpTo) {
    lines.push(`Reconciled up to ${code(coverage.reconciledUpTo)}.`);
  } else if (coverage.periods.length === 0) {
    lines.push('Nothing has been imported yet.');
  } else {
    lines.push(
      coverage.connectsToOpening === 'gap'
        ? 'Not reconciled: the first import does not match the account’s opening balance or date.'
        : 'Not reconciled: there is not enough information to connect the history to the opening balance.',
    );
  }

  if (coverage.periods.length > 0) {
    lines.push('', bold('Imported periods'));
    // The latest periods matter most.
    const shown = coverage.periods.slice(-MAX_LISTED_PERIODS);
    lines.push(...omitted(shown.length, coverage.periods.length, 'earlier'));
    for (const period of shown) {
      lines.push(`• ${span(period.from, period.to)}`);
    }
  }

  const gaps: string[] = [];
  const unknown: string[] = [];
  coverage.links.forEach((link, i) => {
    const before = coverage.periods[i];
    const after = coverage.periods[i + 1];
    if (!before || !after) return;
    if (link.continuity === 'gap') {
      const from = before.to ? addDays(before.to, 1) : null;
      const to = after.from ? addDays(after.from, -1) : null;
      // No missing days: the periods touch but the balances disagree.
      gaps.push(
        from && to && from <= to
          ? `• ${span(from, to)}: no statement covers these days`
          : `• around ${code(before.to ?? '?')}: the balances do not match between two imports`,
      );
    } else if (link.continuity === 'unknown') {
      unknown.push(
        `• between ${code(before.to ?? '?')} and ${code(after.from ?? '?')}: cannot tell whether anything is missing`,
      );
    }
  });
  const capped = (items: string[]) => [
    ...items.slice(0, MAX_LISTED_PROBLEMS),
    ...omitted(MAX_LISTED_PROBLEMS, items.length),
  ];
  if (gaps.length > 0) lines.push('', bold('Gaps'), ...capped(gaps));
  if (unknown.length > 0) lines.push('', bold('Unclear'), ...capped(unknown));

  return lines.join('\n');
}
