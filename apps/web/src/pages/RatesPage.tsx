import ClientTemplates from "../components/rates/ClientTemplates";
import Margins from "../components/rates/Margins";
import Materials from "../components/rates/Materials";
import PriceSources from "../components/rates/PriceSources";
import TaskRates from "../components/rates/TaskRates";
import RamsTemplates from "../components/RamsTemplates";

/** Only administrators reach this page: everything on it can be changed by them, and by nobody else on the server. */
export default function RatesPage() {
  return (
    <div className="stack">
      <div>
        <div className="eyebrow">Price list</div>
        <h1>Rates and assumptions</h1>
        <p className="muted" style={{ maxWidth: "72ch" }}>Rates and products come from Excel workbooks. Sell rate = cost ÷ (1 − margin).</p>
      </div>
      <PriceSources />
      <TaskRates />
      <Materials />
      <Margins />
      <ClientTemplates />
      <RamsTemplates />
    </div>
  );
}
