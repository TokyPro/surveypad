import { useId, useMemo } from "react";
import { money, type Product } from "../types";

interface Props {
  label: string;
  value: string;
  products: Product[];
  finish: string;
  /** `product` is set when the text is that of a listed product: its cost can then be used. */
  onChange: (text: string, product: Product | undefined) => void;
}

/** Any text is accepted; the price lists' products for the finish are suggested. */
export default function ProductInput({ label, value, products, finish, onChange }: Props) {
  const id = useId();
  // Two suppliers can sell the same name at different prices: those are told apart by their supplier.
  const list = useMemo(() => {
    const found = products.filter((p) => p.finish === finish), times = new Map<string, number>();
    for (const p of found) times.set(p.name, (times.get(p.name) ?? 0) + 1);
    return found.map((product) => ({ product, label: times.get(product.name)! > 1 ? `${product.name} (${product.source})` : product.name }));
  }, [products, finish]);
  const change = (text: string) => {
    const product = list.find((o) => o.label === text)?.product;
    onChange(product?.name ?? text, product);
  };
  return (
    <label className="field">
      <span>{label}</span>
      <input list={id} maxLength={200} value={value} placeholder="Type or choose from the price lists" onChange={(e) => change(e.target.value)} />
      <datalist id={id}>{list.map(({ product: p, label: text }) => <option key={p.id} value={text}>{`${p.source} · ${money(p.cost)}/m²`}</option>)}</datalist>
    </label>
  );
}
