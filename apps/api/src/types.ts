import type { FastifyReply, FastifyRequest } from "fastify";

export type Role = "surveyor" | "manager" | "admin";

export interface AppUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  branchId: string | null;
}

declare module "fastify" {
  interface FastifyRequest {
    user: AppUser | null;
  }
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}
