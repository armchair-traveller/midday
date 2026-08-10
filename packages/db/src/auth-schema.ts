import { pgSchema, uuid } from "drizzle-orm/pg-core";

const authSchema = pgSchema("auth");

// Supabase owns this table. Keep the minimal descriptor outside schema.ts so
// Drizzle's relational runtime does not confuse auth.users with public.users.
// schema.ts imports it only to model the public.users foreign key correctly.
export const usersInAuth = authSchema.table("users", {
  id: uuid().primaryKey().notNull(),
});
