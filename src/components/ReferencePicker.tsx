"use client";

import type { Ref } from "react";

export const defaultLimits = { bytes: 3_000_000, pages: 6 };
export type ReferenceLimits = typeof defaultLimits;
const formats: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export function checkedFiles(
  files: File[],
  limits: ReferenceLimits,
  saved: number,
) {
  if (saved + files.length > limits.pages)
    throw Error(
      `Maximum ${limits.pages} pages per document, including saved pages.`,
    );
  const seen = new Set<string>();
  return files.map((file) => {
    const expected = formats[file.name.split(".").pop()?.toLowerCase() ?? ""];
    const type = file.type || expected;
    if (
      !Object.values(formats).includes(type) ||
      (expected && type !== expected)
    )
      throw Error("Select a PDF, JPEG, PNG or WebP file.");
    if (!file.size) throw Error("The selected file is empty.");
    if (file.size > limits.bytes)
      throw Error(`Maximum file size is ${limits.bytes / 1_000_000} MB.`);
    const key = JSON.stringify([file.name, file.size, file.lastModified]);
    if (seen.has(key))
      throw Error("A file was selected twice. Select it once.");
    seen.add(key);
    return file.type
      ? file
      : new File([file], file.name, { type, lastModified: file.lastModified });
  });
}

export function ReferencePicker({
  inputRef,
  label,
  disabled,
  select,
  hidden,
  single,
}: {
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  disabled?: boolean;
  hidden?: boolean;
  single?: boolean;
  select: (files: File[]) => void;
}) {
  return (
    <input
      type="file"
      multiple={!single}
      ref={inputRef}
      hidden={hidden}
      aria-label={label}
      disabled={disabled}
      className={hidden ? "hidden" : "block w-full min-w-0 text-sm"}
      accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        if (files.length) select(files);
      }}
    />
  );
}
