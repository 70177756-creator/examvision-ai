const {test}=require("node:test");
const assert=require("node:assert/strict");
const config=require("../src/lib/deploymentConfig");
const db=require("../src/db");
const blob=require("../src/lib/blobStorage");
const { resolveNeonAuthBaseUrl } = require("../src/lib/emailValidator");

const names=["VERCEL_ENV","VERCEL_OIDC_TOKEN","EXAMVISION_SCANS_STORE_ID","EXAMVISION_SCANS_WEBHOOK_PUBLIC_KEY","BLOB_STORE_ID","BLOB_READ_WRITE_TOKEN","EXAMVISION_ENV","EXAMVISION_DB_DATABASE_URL","EXAMVISION_DB_POSTGRES_URL","DATABASE_URL","POSTGRES_URL","EXAMVISION_PRIVATE_READ_WRITE_TOKEN","VERCEL","NODE_ENV"];
function isolated(values,run){
  const prior=Object.fromEntries(names.map(k=>[k,process.env[k]]));
  for(const k of names)delete process.env[k];
  Object.assign(process.env,values);
  try{return run();}finally{
    for(const k of names)if(prior[k]===undefined)delete process.env[k];else process.env[k]=prior[k];
  }
}
test("Neon integration auth base takes precedence over the derived database endpoint",()=>{
  const prior=process.env;
  try {
    process.env={
      EXAMVISION_DB_DATABASE_URL:"postgresql://example.neon.tech/db",
      EXAMVISION_DB_NEON_AUTH_BASE_URL:"https://auth.invalid/db/auth/",
    };
    assert.equal(resolveNeonAuthBaseUrl(),"https://auth.invalid/db/auth");
    process.env.NEON_AUTH_BASE_URL="https://explicit.invalid/auth";
    assert.equal(resolveNeonAuthBaseUrl(),"https://explicit.invalid/auth");
  } finally {process.env=prior;}
});
test("deployed preview requires dedicated database and private storage settings",()=>{
  isolated({EXAMVISION_ENV:"preview",NODE_ENV:"production"},()=>{
    assert.throws(config.validateDeploymentConfig,/configuration is missing/);
    process.env.EXAMVISION_DB_DATABASE_URL="postgresql://preview.invalid/db";
    assert.throws(config.validateDeploymentConfig,/configuration is missing/);
    assert.throws(blob.privateOptions,/configuration is missing/);
  });
});
test("preview ignores conflicting legacy database aliases",()=>{
  isolated({EXAMVISION_ENV:"preview",NODE_ENV:"production",EXAMVISION_DB_DATABASE_URL:"postgresql://preview.invalid/db",EXAMVISION_DB_POSTGRES_URL:"postgresql://prod.invalid/db",DATABASE_URL:"postgresql://prod2.invalid/db",POSTGRES_URL:"postgresql://prod3.invalid/db",EXAMVISION_PRIVATE_READ_WRITE_TOKEN:"preview-private-token"},()=>{
    config.validateDeploymentConfig();
    assert.deepEqual(db.resolveCandidateDatabaseUrls(),["postgresql://preview.invalid/db"]);
    assert.deepEqual(blob.privateOptions(),{access:"private",token:"preview-private-token"});
  });
});
test("Vercel Preview classified by Vercel as production uses explicit preview isolation",()=>{
  isolated({EXAMVISION_ENV:"preview",NODE_ENV:"production",VERCEL:"1",EXAMVISION_DB_DATABASE_URL:"postgres://isolated-preview.invalid/db",EXAMVISION_PRIVATE_READ_WRITE_TOKEN:"synthetic-private"},()=>{
    assert.equal(config.validateDeploymentConfig().environment,"preview");
    assert.deepEqual(db.resolveCandidateDatabaseUrls(),["postgres://isolated-preview.invalid/db"]);
  });
});
test("invalid environment and non-PostgreSQL database settings fail without disclosing values",()=>{
  isolated({EXAMVISION_ENV:"staging",NODE_ENV:"production"},()=>{
    assert.throws(config.validateDeploymentConfig,/Invalid deployment environment/);
  });
  isolated({EXAMVISION_ENV:"preview",EXAMVISION_DB_DATABASE_URL:"TOP-SECRET",EXAMVISION_PRIVATE_READ_WRITE_TOKEN:"synthetic"},()=>{
    assert.throws(config.validateDeploymentConfig,error=>!error.message.includes("TOP-SECRET"));
  });
});

test("production OIDC selects only the named private store and refreshes identity",()=>{
  isolated({EXAMVISION_ENV:"production",VERCEL:"1",EXAMVISION_DB_DATABASE_URL:"postgres://db.invalid/db",
    BLOB_STORE_ID:"store_other",BLOB_READ_WRITE_TOKEN:"other",EXAMVISION_SCANS_WEBHOOK_PUBLIC_KEY:"synthetic"},()=>{
    assert.throws(config.validateDeploymentConfig);
    process.env.EXAMVISION_SCANS_STORE_ID="store_scans";
    config.validateDeploymentConfig();
    assert.throws(blob.privateOptions);
    process.env.EXAMVISION_PRIVATE_READ_WRITE_TOKEN="old";
    assert.throws(blob.privateOptions);
    for(const oidcToken of ["first","second"]){
      process.env.VERCEL_OIDC_TOKEN=oidcToken;
      assert.deepEqual(blob.privateOptions(),{access:"private",storeId:"store_scans",oidcToken});
    }
    process.env.EXAMVISION_SCANS_STORE_ID="invalid/path";
    assert.throws(config.validateDeploymentConfig);
    assert.throws(blob.privateOptions);
  });
});
