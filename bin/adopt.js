#!/usr/bin/env node
/**
 * Hand the hosts' apartments, which start as samples of the demo account, over to a real host account (src/adopt.js).
 *
 *   npm run adopt -- host@example.org --dry-run     # what would happen, nothing is changed
 *   npm run adopt -- host@example.org
 *
 * The account must exist: its host creates it on the login page ("Create a host account"). In Docker:
 *   docker exec -it <container> node bin/adopt.js host@example.org --dry-run
 * --force goes ahead although the apartments hold entries that the samples do not come with (they are deleted).
 */
const USAGE = "usage: npm run adopt -- <e-mail of the host account> [--dry-run] [--force]";
const args = process.argv.slice(2), flags = args.filter(a => a.startsWith("-")), rest = args.filter(a => !a.startsWith("-"));
if (flags.includes("--help")) { console.log(USAGE); process.exit(0); }
// exactly one address and only known options: a mistyped --dryrun must not become a real run
if (rest.length !== 1 || flags.some(f => !["--dry-run", "--force"].includes(f))) { console.error(USAGE); process.exit(1); }
// "npm run adopt <e-mail> --dry-run" without the "--": npm keeps the option for itself and says so in the environment
const dryRun = flags.includes("--dry-run") || process.env.npm_config_dry_run === "true", force = flags.includes("--force");
const { adoptSamples, hostAccounts, ownEntriesText } = await import("../src/adopt.js");
try {
  const r = adoptSamples(rest[0], { dryRun, force });
  const n = r.removed, will = dryRun ? "would be" : "were";
  if (!r.moved.length) console.log(`Nothing to move: the demo account has none of the hosts' apartments that ${r.host.email} does not have already.`);
  else {
    console.log(`${r.moved.length} apartment(s) ${will} moved to ${r.host.name} <${r.host.email}>: ${r.moved.join(", ")}`);
    console.log(`Their entries ${will} deleted: ${n.bookings} booking(s), ${n.requests} request(s), ${n.blocks} blocked range(s), ${n.filings} filing(s), ${n.taxPayments} tax payment(s), ${r.files} file(s).`);
    const own = ownEntriesText(r.own);
    if (own) console.log(`Of these, the samples do not come with: ${own}. ${dryRun ? "The real run stops for them unless you add --force." : "Deleted with --force."}`);
  }
  if (r.left.length) console.log(`Left with the demo account, because the account already has an apartment of that name: ${r.left.join(", ")}`);
  if (!r.listed) console.log(`Note: LISTING_HOSTS does not name ${r.host.email}, so the start page will not show these apartments. Add the address to LISTING_HOSTS and restart.`);
  console.log("Host accounts on this installation:");
  for (const o of hostAccounts()) console.log(`  ${o.id}  ${o.email}  (${o.name}; since ${String(o.created_at || "").slice(0, 10)}; ${o.apartments} apartment(s)${o.demo ? "; the demo account" : ""})`);
  if (dryRun) console.log("Dry run: nothing was changed.");
} catch (e) { console.error(e.message); process.exit(1); }
