export type DeploymentEnvironment = "local" | "preview" | "production";

export function deploymentEnvironment(): DeploymentEnvironment {
  const configured = process.env.EXAMVISION_ENV?.trim().toLowerCase();
  if (configured === "preview" || configured === "production") return configured;
  if (configured) throw new Error("Invalid deployment environment configuration");
  if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production")
    return "production";
  return "local";
}

export function privateStorageConfig() {
  const storeId = process.env.EXAMVISION_SCANS_STORE_ID?.trim();
  if (storeId) {
    if (!/^(?:store_)?[a-zA-Z0-9]{1,63}$/.test(storeId))
      throw new Error("Private storage configuration is invalid");
    return { storeId };
  }
  const token = process.env.EXAMVISION_PRIVATE_READ_WRITE_TOKEN?.trim();
  if (!token) throw new Error("Required deployment configuration is missing");
  return { token };
}

export function validateDeploymentConfig(): { environment: DeploymentEnvironment } {
  const environment = deploymentEnvironment();
  if (environment !== "local" && !process.env.EXAMVISION_DB_DATABASE_URL?.trim())
    throw new Error("Required deployment configuration is missing");
  if (environment !== "local" && !/^postgres(?:ql)?:\/\//.test(process.env.EXAMVISION_DB_DATABASE_URL!.trim()))
    throw new Error("Required deployment configuration is invalid");
  if (environment !== "local") privateStorageConfig();
  return { environment };
}
