import { useState } from 'react';
import { Search } from 'lucide-react';

/**
 * A product box you can type in: it shows only the products whose name, code or details match.
 * With onCustom(name), what was typed can also be added as a product that isn't in stock (last row).
 */
export default function ProductSearch({ catalog, value, onPick, onCustom, placeholder = 'Search a product…' }) {
  const chosen = catalog.find((i) => String(i.id) === String(value));
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = catalog
    .filter((i) => {
      const text = [i.name, i.brand, i.model, i.sku, i.barcode, i.category, i.specs]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .slice(0, 50);
  if (onCustom && q.trim()) matches.push({ id: 'custom', custom: q.trim() });
  const pick = (i) => {
    if (i.custom) onCustom(i.custom);
    else onPick(String(i.id));
    setQ('');
    setOpen(false);
  };
  function onKey(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setHi((h) => Math.min(h + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHi((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Enter') {
      if (open && matches[hi]) {
        e.preventDefault();
        pick(matches[hi]);
      }
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setOpen(false);
    }
  }
  return (
    <div className="product-search">
      <Search className="product-search-icon" />
      <input
        value={open ? q : chosen ? `${chosen.name} · ${chosen.quantity} ${chosen.unit} left` : q}
        placeholder={placeholder}
        aria-label="Product"
        onFocus={() => {
          setOpen(true);
          setHi(0);
        }}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onKeyDown={onKey}
      />
      {open && (
        <ul className="product-search-list" role="listbox">
          {matches.length === 0 && <li className="empty">No product matches “{q}”</li>}
          {matches.map((i, n) => (
            <li
              key={i.id}
              role="option"
              aria-selected={n === hi}
              className={n === hi ? 'hi' : ''}
              onMouseEnter={() => setHi(n)}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(i);
              }}
            >
              <span>{i.custom ? `+ Add “${i.custom}”` : i.name}</span>
              <small>{i.custom ? 'not from my stock' : `${i.quantity} ${i.unit} left`}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
