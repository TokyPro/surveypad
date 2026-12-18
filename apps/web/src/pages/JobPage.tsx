import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useParams } from "react-router-dom";
import { ApiError } from "../api";
import { loadJob, useQueue } from "../sync";
import { JOB_TABS } from "../stages";
import SurveyTab from "./job/SurveyTab";
import PlanTab from "./job/PlanTab";
import PricingTab from "./job/PricingTab";
import CustomerTab from "./job/CustomerTab";
import SheetsTab from "./job/SheetsTab";
import RamsTab from "./job/RamsTab";

/** Loads the job and shows the tab named in the address. Every tab gets the same properties. */
export default function JobPage() {
  const { id, tab } = useParams<{ id: string; tab: string }>();
  const qc = useQueryClient(), queue = useQueue(id);
  const job = useQuery({ queryKey: ["job", id], queryFn: () => loadJob(id!), enabled: !!id });

  if (!JOB_TABS.some(([t]) => t === tab)) return <Navigate to={`/jobs/${id}/survey`} replace />;
  if (job.isLoading) return <div className="panel"><span className="spinner" /></div>;
  if (!job.data) {
    const err = job.error as ApiError | null;
    return (
      <div className="panel stack">
        <div className="note bad">{err?.status === 404 ? "This job doesn't exist, or isn't yours to open." : err?.message ?? "It could not be loaded"}</div>
        <Link to="/">Back to jobs</Link>
        {queue.length > 0 && <Link to="/pending">{queue.length} item(s) of this job are waiting on this device</Link>}
      </div>
    );
  }
  const props = {
    job: job.data, queue,
    onChanged: () => { void qc.invalidateQueries({ queryKey: ["job", id] }); void qc.invalidateQueries({ queryKey: ["jobs"] }); },
  };
  return (
    <>
      {job.error && <div className="note warn" style={{ marginBottom: 12 }}>This job could not be refreshed ({(job.error as ApiError).message}). What you see may be out of date.</div>}
      {/* Stays mounted: text that can't be saved yet survives a look at another tab. */}
      <div hidden={tab !== "survey"}><SurveyTab key={id} {...props} active={tab === "survey"} /></div>
      {tab === "plan" && <PlanTab {...props} />}
      {tab === "pricing" && <PricingTab {...props} />}
      {tab === "quote" && <CustomerTab {...props} />}
      {tab === "sheets" && <SheetsTab {...props} />}
      {tab === "rams" && <RamsTab {...props} />}
    </>
  );
}
