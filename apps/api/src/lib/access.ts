import type { AppUser } from "../types.js";

export interface JobScope {
  surveyorId: string | null;
  branchId: string | null;
  firstSentAt: Date | null;
}

/** Surveyors see their own dossiers, managers their branch, administrators everything. */
export function canViewJob(user: AppUser, job: JobScope): boolean {
  if (user.role === "admin") return true;
  if (user.role === "manager") return job.branchId === user.branchId;
  return job.surveyorId === user.id;
}

export function canEditJob(user: AppUser, job: JobScope): boolean {
  return canViewJob(user, job);
}

export function canApprove(user: AppUser): boolean {
  return user.role === "admin" || user.role === "manager";
}

/** A dossier that has never been sent may be removed by its surveyor or manager; an admin can always remove one. */
export function canDeleteJob(user: AppUser, job: JobScope): boolean {
  if (user.role === "admin") return true;
  return job.firstSentAt === null && canViewJob(user, job);
}

export function canManageRates(user: AppUser): boolean {
  return user.role === "admin";
}

export function canManageUsers(user: AppUser): boolean {
  return user.role === "admin";
}

export function canSeeAllBranches(user: AppUser): boolean {
  return user.role === "admin";
}
