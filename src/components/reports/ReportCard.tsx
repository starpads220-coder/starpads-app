"use client";

import { useState, useCallback, useEffect } from "react";
import { PeriodSelector, type PeriodSelection, getDefaultSelection } from "./PeriodSelector";
import { showToast } from "@/components/ui/Toast";
import { downloadBlob } from "@/lib/file-download";
import { todayInEat } from "@/lib/account-period";

type GeneratedFile = { blob: Blob; filename: string };

interface ReportCardProps {
  title: string;
  subtitle?: string;
  onGenerate: (selection: PeriodSelection) => Promise<void | GeneratedFile>;
  eastAfricaDates?: boolean;
}

export function ReportCard({ title, subtitle, onGenerate, eastAfricaDates }: ReportCardProps) {
  const [selection, setSelection] = useState<PeriodSelection>(() => getDefaultSelection(eastAfricaDates ? todayInEat() : undefined));
  const [generating, setGenerating] = useState(false);
  const [ready, setReady] = useState<{ url: string; filename: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  useEffect(() => () => {
    if (ready) URL.revokeObjectURL(ready.url);
  }, [ready]);

  const handleGenerate = useCallback(async () => {
    setGenerating(true);
    setReady(null);
    setErrorMessage("");
    try {
      const file = await onGenerate(selection);
      if (file) {
        setReady({ url: URL.createObjectURL(file.blob), filename: file.filename });
        downloadBlob(file.blob, file.filename);
      } else {
        showToast(`${title} downloaded successfully.`, "success");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : `${title} could not be downloaded.`;
      setErrorMessage(message);
      showToast(message, "error");
    } finally {
      setGenerating(false);
    }
  }, [selection, onGenerate, title]);

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
      {subtitle && <p className="text-sm text-gray-500 mt-1">{subtitle}</p>}
      <fieldset className="mt-4" disabled={generating}>
        <PeriodSelector value={selection} eastAfricaDates={eastAfricaDates} onChange={next => {
          setReady(null);
          setErrorMessage("");
          setSelection(next);
        }} />
      </fieldset>
      <div className="mt-4">
        <button
          type="button"
          onClick={handleGenerate}
          disabled={generating}
          className="rounded-md bg-gray-900 px-6 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50 transition-colors"
        >
          {generating ? "Generating..." : "Download PDF"}
        </button>
        {errorMessage && <p role="alert" className="mt-3 text-sm text-red-700">{errorMessage}</p>}
        {ready && <p role="status" className="mt-3 text-sm">
          PDF ready. <a className="text-blue-700 underline" href={ready.url} download={ready.filename}>Save PDF</a>
          {" or "}<a className="text-blue-700 underline" href={ready.url} target="_blank" rel="noopener noreferrer">open it in a new tab</a>.
        </p>}
      </div>
    </div>
  );
}
