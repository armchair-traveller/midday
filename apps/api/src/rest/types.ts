import type { Session } from "@api/utils/auth";
import type { Scope } from "@api/utils/scopes";
import type { Database } from "@midday/db/client";
import type { getUserById } from "@midday/db/queries";

export type User = NonNullable<Awaited<ReturnType<typeof getUserById>>>;

export type Context = {
  Variables: {
    db: Database;
    session: Session;
    teamId: string;
    teamRole: "owner" | "member" | null;
    authType: "jwt" | "oauth" | "apiKey";
    clientIp?: string;
    scopes?: Scope[];
    user?: User;
  };
};
