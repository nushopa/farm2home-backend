/**
 * One-off migration for "one account per phone number".
 *
 *   node scripts/backfillPhoneNumbers.js           # dry run: only reports
 *   node scripts/backfillPhoneNumbers.js --apply   # writes phone_normalized
 *   add --production to use .env.production (like the other scripts)
 *
 * For every customer with a phone number it works out the canonical form
 * (+234...) and, if no OTHER account already has that number, saves it to
 * phone_normalized (which has a unique index).
 *
 * It never deletes or merges accounts. When two accounts share a number, the
 * OLDEST keeps it; the others are listed in the report and left without a
 * normalised number (they can still sign in with their email). Resolve those by
 * hand - for example by asking the later account to add its own number from the
 * Refer & Earn screen.
 *
 * Needs MONGO_DB in the environment (same as the app).
 */
const production = process.argv.includes("--production");
require("dotenv").config({ path: production ? ".env.production" : ".env" });
const mongoose = require("mongoose");
const Customer = require("../models/Customer");
const { normalizePhone } = require("../lib/util/phone");

const APPLY = process.argv.includes("--apply");

(async () => {
  if (!process.env.MONGO_DB) {
    console.error("MONGO_DB is not set. Check your .env file.");
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_DB);

  const customers = await Customer.find({ phone_number: { $nin: [null, ""] } })
    .select("first_name last_name email role phone_number phone_normalized createdAt")
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  const owner = new Map(); // normalized -> first (oldest) customer
  const invalid = [];
  const duplicates = [];
  let toWrite = 0;

  for (const c of customers) {
    const n = normalizePhone(c.phone_number);
    if (!n.ok) {
      invalid.push(c);
      continue;
    }
    const first = owner.get(n.value);
    if (first) {
      duplicates.push({ keeps: first, loses: c, phone: n.value });
      continue;
    }
    owner.set(n.value, c);
    if (c.phone_normalized !== n.value) {
      toWrite += 1;
      if (APPLY) {
        await Customer.updateOne({ _id: c._id }, { $set: { phone_normalized: n.value } });
      }
    }
  }

  const label = (c) => `${c.first_name} ${c.last_name} <${c.email}> (role ${c.role})`;
  console.log(`\nCustomers with a phone number: ${customers.length}`);
  console.log(`${APPLY ? "Updated" : "Would update"}: ${toWrite}`);

  console.log(`\nInvalid / unrecognised phone numbers: ${invalid.length}`);
  invalid.forEach((c) => console.log(`  - ${label(c)}  "${c.phone_number}"`));

  console.log(`\nDuplicate phone numbers: ${duplicates.length}`);
  duplicates.forEach((d) =>
    console.log(`  - ${d.phone}\n      keeps: ${label(d.keeps)}\n      needs a new number: ${label(d.loses)}`),
  );

  if (!APPLY) console.log("\nDry run only. Re-run with --apply to save.");
  await mongoose.disconnect();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
