-- Guests: visitors who try Matteo without an account (Better Auth's anonymous plugin). They are ordinary users with
-- "isAnonymous" set, so every query that filters on the user id covers them too, and deleting the row deletes all
-- they own. See src/lib/repo/guests.ts.
ALTER TABLE "user" ADD COLUMN "isAnonymous" boolean DEFAULT false;

-- The cleanup finds old guests, and the guests' shared image quota sums their images.
CREATE INDEX "user_anonymous_created_idx" ON "user" ("createdAt") WHERE "isAnonymous";

-- A message of a ready-made example conversation that a guest was given. A conversation with only these was never
-- used by anyone, and isn't carried over when the guest creates an account.
ALTER TABLE messages ADD COLUMN is_example boolean NOT NULL DEFAULT false;
