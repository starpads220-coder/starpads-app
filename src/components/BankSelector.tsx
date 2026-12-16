"use client";

import { useRealtimeCollection } from "@/hooks/use-firestore-query";
import { DEFAULT_BANK, DEFAULT_BANK_ID, type BankInstitution } from "@/lib/banking";

export function BankSelector({ value, onChange, label = "Bank account" }: { value?: string; onChange: (id: string) => void; label?: string }) {
  const banks = useRealtimeCollection<BankInstitution>("bankAccounts");
  return <label className="block text-sm font-medium text-gray-700">{label}
    <select required className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm" value={value || DEFAULT_BANK_ID} onChange={event => onChange(event.target.value)}>
      {[DEFAULT_BANK, ...banks.data.filter(bank => bank.id !== DEFAULT_BANK_ID && bank.active)].map(bank => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
    </select>
  </label>;
}
