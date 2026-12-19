export function secret(name: "AUTH_SECRET" | "PII_MASK_SALT") {
  const value = process.env[name];
  if (!value?.trim()) throw new Error("Missing security configuration");
  return value;
}
