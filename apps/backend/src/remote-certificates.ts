import { execFile } from "node:child_process";
import { X509Certificate, createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { isIP } from "node:net";
import { promisify } from "node:util";

/** TLS identity served by the approved-client listener. Private keys never leave `credentials/`. */
export interface RemoteCertificate {
  readonly key: string;
  readonly cert: string;
  /** PEM clients pin (desktop) or install (browser); the leaf itself for a provided certificate. */
  readonly trustAnchor: string;
  readonly fingerprint: string;
  readonly source: "factory" | "provided";
}

/** Uppercase colon-separated SHA-256 of the DER certificate, as browsers and Keychain show it. */
function certificateFingerprint(pem: string): string {
  const der = new X509Certificate(pem).raw;
  return createHash("sha256").update(der).digest("hex").toUpperCase().match(/../g)!.join(":");
}

/** Every name a client on the LAN or tailnet may use for this host when the leaf is issued. */
export function remoteServerNames(allowedHosts: readonly string[]): {
  readonly dns: readonly string[];
  readonly ips: readonly string[];
} {
  const ips = new Set(["127.0.0.1", "::1"]);
  for (const addresses of Object.values(networkInterfaces()))
    for (const address of addresses ?? []) if (!address.internal) ips.add(address.address);
  const host = hostname().toLowerCase();
  const dns = new Set(["localhost", ...allowedHosts]);
  if (/^[a-z0-9.-]+$/.test(host)) dns.add(host.endsWith(".local") ? host : `${host}.local`);
  return { dns: [...dns].sort(), ips: [...ips].filter((ip) => isIP(ip) !== 0).sort() };
}

const openssl = existsSync("/usr/bin/openssl") ? "/usr/bin/openssl" : "openssl";
const run = (args: readonly string[], cwd: string) =>
  promisify(execFile)(openssl, args, { cwd, timeout: 30_000, env: { PATH: "/usr/bin:/bin" } });

const AUTHORITY_DAYS = 3650;
const LEAF_DAYS = 397;
const DEVICE_CLOCK_LAG_DAYS = 1;
const DAY_MS = 24 * 3600_000;
const RENEW_BEFORE_MS = 30 * DAY_MS;

async function writePrivate(path: string, contents: string) {
  await writeFile(`${path}.next`, contents, { mode: 0o600 });
  await rename(`${path}.next`, path);
}

async function requestCertificate(work: string, name: string, subject: string) {
  await run(
    [
      "req",
      "-new",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-pkeyopt",
      "ec_param_enc:named_curve",
      "-nodes",
      "-keyout",
      `${name}-key.pem`,
      "-out",
      `${name}.csr`,
      "-subj",
      `/CN=${subject}`,
    ],
    work,
  );
}

const SIGNING_CONFIGURATION = `[ca]
default_ca=issuer
[issuer]
database=issued.txt
serial=serial.txt
new_certs_dir=.
default_md=sha256
policy=subject
[subject]
commonName=supplied
`;

const opensslTime = (at: Date) => `${at.toISOString().slice(2, 19).replace(/[-:T]/g, "")}Z`;

async function signCertificate(
  work: string,
  name: string,
  issuer: readonly string[],
  days: number,
  extensions: readonly string[],
) {
  await Promise.all([
    writeFile(join(work, "signing.cnf"), SIGNING_CONFIGURATION),
    writeFile(join(work, "issued.txt"), ""),
    writeFile(join(work, "serial.txt"), `${randomBytes(8).toString("hex")}\n`),
    writeFile(join(work, `${name}.cnf`), `${extensions.join("\n")}\n`),
  ]);
  await run(
    [
      "ca",
      "-config",
      "signing.cnf",
      "-batch",
      "-notext",
      ...issuer,
      "-in",
      `${name}.csr`,
      "-out",
      `${name}.pem`,
      "-startdate",
      opensslTime(new Date(Date.now() - DEVICE_CLOCK_LAG_DAYS * DAY_MS)),
      "-days",
      String(days - DEVICE_CLOCK_LAG_DAYS),
      "-extfile",
      `${name}.cnf`,
    ],
    work,
  );
}

async function keepIssued(directory: string, work: string, name: string) {
  for (const file of [`${name}-key.pem`, `${name}.pem`])
    await writePrivate(join(directory, file), await readFile(join(work, file), "utf8"));
}

async function createAuthority(directory: string, work: string) {
  await requestCertificate(work, "ca", "AgentEasel host authority");
  await signCertificate(work, "ca", ["-selfsign", "-keyfile", "ca-key.pem"], AUTHORITY_DAYS, [
    "basicConstraints=critical,CA:TRUE,pathlen:0",
    "keyUsage=critical,keyCertSign,cRLSign",
  ]);
  await keepIssued(directory, work, "ca");
}

async function issueLeaf(
  directory: string,
  work: string,
  names: ReturnType<typeof remoteServerNames>,
) {
  const san = [...names.dns.map((name) => `DNS:${name}`), ...names.ips.map((ip) => `IP:${ip}`)];
  await requestCertificate(work, "server", "AgentEasel");
  await signCertificate(
    work,
    "server",
    ["-cert", join(directory, "ca.pem"), "-keyfile", join(directory, "ca-key.pem")],
    LEAF_DAYS,
    [
      `subjectAltName=${san.join(",")}`,
      "basicConstraints=critical,CA:FALSE",
      "keyUsage=critical,digitalSignature",
      "extendedKeyUsage=serverAuth",
    ],
  );
  await keepIssued(directory, work, "server");
  await writePrivate(join(directory, "server-names.json"), JSON.stringify(names));
}

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

/** A leaf is reissued when names change or expiry nears; the authority clients trust is kept. */
async function leafIsCurrent(directory: string, names: ReturnType<typeof remoteServerNames>) {
  const [leaf, saved] = await Promise.all([
    readIfPresent(join(directory, "server.pem")),
    readIfPresent(join(directory, "server-names.json")),
  ]);
  if (!leaf || saved !== JSON.stringify(names)) return false;
  return Date.parse(new X509Certificate(leaf).validTo) - Date.now() > RENEW_BEFORE_MS;
}

export async function ensureRemoteCertificate(
  credentialsDirectory: string,
  names: ReturnType<typeof remoteServerNames>,
  provided?: { readonly certFile: string; readonly keyFile: string },
): Promise<RemoteCertificate> {
  if (provided) {
    const [cert, key] = await Promise.all([
      readFile(provided.certFile, "utf8"),
      readFile(provided.keyFile, "utf8"),
    ]);
    return {
      cert,
      key,
      trustAnchor: cert,
      fingerprint: certificateFingerprint(cert),
      source: "provided",
    };
  }
  const directory = join(credentialsDirectory, "tls");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const work = await mkdtemp(join(directory, "issue-"));
  try {
    if (!existsSync(join(directory, "ca.pem")) || !existsSync(join(directory, "ca-key.pem")))
      await createAuthority(directory, work);
    if (!(await leafIsCurrent(directory, names))) await issueLeaf(directory, work, names);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  const [cert, key, authority] = await Promise.all([
    readFile(join(directory, "server.pem"), "utf8"),
    readFile(join(directory, "server-key.pem"), "utf8"),
    readFile(join(directory, "ca.pem"), "utf8"),
  ]);
  return {
    cert: cert + authority,
    key,
    trustAnchor: authority,
    fingerprint: certificateFingerprint(authority),
    source: "factory",
  };
}
