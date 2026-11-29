/**
 * Creates read-only MongoDB views that split the single `customers`
 * collection by account type, so each group shows up as its own
 * "collection" in Atlas / Compass:
 *
 *   shoppers     -> role 2001 (customers)
 *   market_reps  -> role 6000
 *   admins       -> role 5000
 *   riders       -> role 7000 (only if any rider accounts live in customers)
 *
 * Safe to run any time and as often as you like:
 *   - it never touches, moves or copies your data (views are just saved queries)
 *   - the app keeps reading/writing the normal `customers` collection
 *   - views are re-created each run, so re-run it after editing VIEWS below
 *
 * Password hashes and OAuth provider ids are hidden from every view.
 * Views are READ-ONLY: edit records in the real `customers` collection.
 *
 * Usage (from the backend folder):
 *   node scripts/createRoleViews.js                  # uses .env        (local DB)
 *   node scripts/createRoleViews.js --production     # uses .env.production
 *   node scripts/createRoleViews.js --remove         # drops the views again
 */
const production = process.argv.includes("--production");
require("dotenv").config({ path: production ? ".env.production" : ".env" });

const mongoose = require("mongoose");
const ROLES = require("../constant/roles");
const Customer = require("../models/Customer");

const SOURCE = Customer.collection.collectionName; // "customers"

// Fields that must never be visible when browsing the views.
const HIDDEN_FIELDS = { password: 0, provider_id: 0 };

const VIEWS = [
  { name: "shoppers", role: ROLES.CUSTOMER },
  { name: "market_reps", role: ROLES.MARKET_REP },
  { name: "admins", role: ROLES.ADMIN },
  { name: "riders", role: ROLES.DRIVER },
];

const remove = process.argv.includes("--remove");

(async () => {
  if (!process.env.MONGO_DB) {
    console.error("MONGO_DB is not set. Check your .env / .env.production file.");
    process.exit(1);
  }

  try {
    await mongoose.connect(process.env.MONGO_DB);
    const db = mongoose.connection.db;
    console.log(`Connected to database: ${mongoose.connection.name}`);
    console.log(`Source collection: ${SOURCE}\n`);

    const existing = new Set(
      (await db.listCollections().toArray()).map((c) => c.name),
    );

    for (const { name, role } of VIEWS) {
      if (existing.has(name)) {
        const info = (await db.listCollections({ name }).toArray())[0];
        if (info?.type !== "view") {
          // Refuse to drop a real collection that merely shares the name.
          console.error(
            `SKIPPED "${name}": a real collection with that name already exists. ` +
              "Rename it or change the view name in VIEWS.",
          );
          continue;
        }
        await db.dropCollection(name); // drops only the view definition
      }

      if (remove) {
        console.log(`Removed view: ${name}`);
        continue;
      }

      await db.createCollection(name, {
        viewOn: SOURCE,
        pipeline: [
          { $match: { role } },
          { $project: HIDDEN_FIELDS },
          { $sort: { createdAt: -1 } },
        ],
      });

      const count = await db.collection(name).countDocuments();
      console.log(`Created view: ${name.padEnd(12)} role ${role}  ->  ${count} record(s)`);
    }

    if (!remove) {
      const total = await Customer.countDocuments();
      const other = await Customer.countDocuments({
        role: { $nin: VIEWS.map((v) => v.role) },
      });
      console.log(`\nTotal in ${SOURCE}: ${total}`);
      if (other > 0) {
        console.log(
          `Note: ${other} record(s) have a role not covered by any view.`,
        );
      }
    }
  } catch (err) {
    console.error("Failed:", err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
