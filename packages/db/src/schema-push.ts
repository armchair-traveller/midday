export * from "./schema";

// Exclude `usersInAuth` from `drizzle-kit push` so it does not attempt to
// create a `"auth.users"` table in `public` or collide on `users_pkey` with
// `public.users`. Runtime queries continue to import `./schema` unchanged.
export const usersInAuth = undefined as never;
export const usersInAuthRelations = undefined as never;
