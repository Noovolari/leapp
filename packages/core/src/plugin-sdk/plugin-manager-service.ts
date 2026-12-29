import { IPlugin, IPluginMetadata } from "./interfaces/i-plugin";
import { INativeService } from "../interfaces/i-native-service";
import { LoggedEntry, LoggedException, LogLevel, LogService } from "../services/log-service";
import { constants } from "../models/constants";
import { Repository } from "../services/repository";
import { SessionType } from "../models/session-type";
import { OperatingSystem } from "../models/operating-system";
import { Session } from "../models/session";
import { SessionFactory } from "../services/session-factory";
import { PluginEnvironment } from "./plugin-environment";
import { AwsCredentialsPlugin } from "./aws-credentials-plugin";
import { PluginInstallCandidate, PluginInstallSource } from "./plugin-install-candidate";

export class PluginContainer {
  public pluginInstances: IPlugin[];

  constructor(public metadata: IPluginMetadata) {
    this.pluginInstances = [];
  }
}

export class PluginManagerService {
  private _pluginContainers: PluginContainer[];
  private _requireModule;
  private _hashElement;
  private _pluginDir = "plugins";
  private _refusedLinks = new Set<string>();
  private _installRequestPending = false;

  constructor(
    public pluginEnvironment: PluginEnvironment,
    private nativeService: INativeService,
    private logService: LogService,
    private repository: Repository,
    private sessionFactory: SessionFactory,
    private http: any
  ) {
    this._pluginContainers = [];
    this._requireModule = nativeService.requireModule;
    this._hashElement = nativeService.hashElement.hashElement;
  }

  private static hostOf(url: string): string {
    try {
      return new URL(url).host;
    } catch (_) {
      return String(url);
    }
  }

  private static base64Decoding(input): Buffer {
    return Buffer.from(input, "base64");
  }

  get pluginContainers(): PluginContainer[] {
    return this._pluginContainers;
  }

  getPluginByName(name: string): PluginContainer {
    return this._pluginContainers.find((plugin) => plugin.metadata.uniqueName === name);
  }

  verifyAndGeneratePluginFolderIfMissing(): void {
    if (!this.nativeService.fs.existsSync(this.nativeService.os.homedir() + "/" + constants.leappDir + "/" + this._pluginDir)) {
      this.nativeService.fs.mkdirSync(this.nativeService.os.homedir() + "/" + constants.leappDir + "/" + this._pluginDir);
    }
  }

  async loadFromPluginDir(): Promise<void> {
    this._pluginContainers = [];
    const options = {
      folders: { include: ["*.*"] },
      files: { exclude: ["signature", ".DS_Store", "package-lock.json"] },
    };

    const pluginDirContent = this.nativeService.fs.readdirSync(this.nativeService.os.homedir() + "/" + constants.leappDir + "/" + this._pluginDir);
    for (const pluginName of pluginDirContent) {
      const pluginFilePath = this.nativeService.os.homedir() + "/" + constants.leappDir + "/" + this._pluginDir + "/" + pluginName;
      const isDir = this.nativeService.fs.existsSync(pluginFilePath) && this.nativeService.fs.lstatSync(pluginFilePath).isDirectory();
      if (isDir) {
        // VALIDATION PROCESS
        const { packageJson, isPluginValid } = await this.validatePlugin(pluginFilePath, options, pluginName);

        // HANDLE PACKAGE.JSON ERROR
        let metadata: IPluginMetadata;
        try {
          metadata = this.extractMetadata(packageJson);
        } catch (errors) {
          this.logService.log(
            new LoggedEntry(`missing or invalid values in plugin ${pluginName} package.json: ${errors.message}`, this, LogLevel.warn, true)
          );
          continue;
        }

        // CHECK VALIDATION
        if (!isPluginValid) {
          this.logService.log(new LoggedEntry(`Signature not verified for plugin: ${pluginName}`, this, LogLevel.warn, true));
          await this.nativeService.fs.remove(pluginFilePath);
          continue;
        }

        // LOAD
        try {
          if (this.nativeService.fs.existsSync(pluginFilePath + "/plugin.js")) {
            const pluginModule = this._requireModule(pluginFilePath + "/plugin.js");
            this.logService.log(new LoggedEntry(`loading ${pluginName} plugin`, this, LogLevel.info, false));

            const pluginContainer = new PluginContainer(metadata);
            const pluginClasses = Object.values(pluginModule) as any[];
            for (const pluginClass of pluginClasses) {
              const pluginInstance = new pluginClass(this.pluginEnvironment, this.sessionFactory) as IPlugin;
              (pluginInstance as any).metadata = metadata;
              pluginContainer.pluginInstances.push(pluginInstance);
            }
            this._pluginContainers.push(pluginContainer);
            if (!this.repository.getPluginStatus(metadata.uniqueName)) {
              this.repository.createPluginStatus(metadata.uniqueName);
            }
          }
        } catch (error) {
          this.logService.log(new LoggedException(`error loading plugin ${pluginName}: ${error.message}`, this, LogLevel.error, true));
        }
      }
    }
  }

  unloadAllPlugins(): void {
    this._pluginContainers = [];
  }

  unloadSinglePlugin(name: string): void {
    const pluginIndex = this._pluginContainers.map((p) => p.metadata.uniqueName).indexOf(name);
    if (pluginIndex > -1) {
      this._pluginContainers.splice(pluginIndex, 1);
    }
  }

  testRsaSignToBase64(message: string): string {
    const privateKey = "fake-rsa-key";
    const signer = this.nativeService.crypto.createSign("sha256");
    signer.update(message);
    signer.end();
    const signature = signer.sign({
      key: privateKey,
      format: "pem",
      type: "pkcs1",
      passphrase: "fake-passphrase",
    });
    return signature.toString("Base64");
  }

  availableAwsCredentialsPlugins(os: OperatingSystem, session: Session): AwsCredentialsPlugin[] {
    const list = this._pluginContainers.filter((plugin) => {
      const active = this.repository.getPluginStatus(plugin?.metadata?.uniqueName)?.active;
      const supportedOS = plugin?.metadata?.supportedOS?.includes(os);
      const supportedSome = plugin?.metadata?.supportedSessions?.some((supportedSession) =>
        this.sessionFactory.getCompatibleTypes(supportedSession).includes(session.type)
      );
      return active && supportedOS && supportedSome;
    });
    let arrayToReturn = [];
    list.forEach((pluginContainer) => {
      arrayToReturn = arrayToReturn.concat(pluginContainer.pluginInstances.filter((plugin) => plugin.pluginType === AwsCredentialsPlugin.name));
    });
    return arrayToReturn;
  }

  parsePluginLink(input: string): string {
    let packageName = input;
    for (const scheme of [constants.urlScheme, "leapp"]) {
      if (packageName.startsWith(`${scheme}://`)) {
        packageName = packageName.substring(scheme.length + 3);
        break;
      }
    }
    if (packageName.endsWith("/")) {
      packageName = packageName.substring(0, packageName.length - 1);
    }
    if (packageName.length > 214 || !/^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(packageName)) {
      throw new LoggedException(`${packageName} is not a valid npm package name`, this, LogLevel.error, true);
    }
    return packageName;
  }

  async inspectPlugin(input: string): Promise<PluginInstallCandidate> {
    const packageName = this.parsePluginLink(input);
    const encodedName = packageName.replace("/", "%2F");
    const npmMetadata = await this.http.get(`https://registry.npmjs.org/${encodedName}`, { responseType: "json" }).toPromise();
    if (!npmMetadata["keywords"] || !npmMetadata["keywords"].includes(constants.npmRequiredPluginKeyword)) {
      throw new LoggedException(`${packageName} is not a Leapp plugin`, this, LogLevel.error, true);
    }
    const version = npmMetadata["dist-tags"].latest;
    const versionMetadata = npmMetadata.versions[version];
    const dist = versionMetadata.dist ?? {};
    const warnings: string[] = [];

    const tarballUrl: string = dist.tarball;
    if (!tarballUrl?.startsWith("https://registry.npmjs.org/")) {
      warnings.push(`The package is downloaded from outside the npm registry (${PluginManagerService.hostOf(tarballUrl)}).`);
    }
    let integrity: string | undefined;
    if (typeof dist.integrity === "string" && /^sha512-[A-Za-z0-9+/]+={0,2}$/.test(dist.integrity)) {
      integrity = dist.integrity;
    } else {
      warnings.push("The npm registry publishes no sha512 checksum for this version, so the download cannot be verified.");
    }

    const author = versionMetadata.author ?? npmMetadata.author;
    const publisher: string = versionMetadata._npmUser?.name ?? author?.name ?? (typeof author === "string" ? author : undefined) ?? "unknown";
    const repository = versionMetadata.repository ?? npmMetadata.repository;
    const repositoryRaw: string | undefined = typeof repository === "string" ? repository : repository?.url;
    const description: string = versionMetadata.description ?? npmMetadata.description ?? "";
    const firstPublishedAt: string | undefined = npmMetadata.time?.created;
    const weeklyDownloads = await this.weeklyDownloads(encodedName);
    const newPackage = firstPublishedAt !== undefined && Date.now() - new Date(firstPublishedAt).getTime() < 30 * 24 * 60 * 60 * 1000;

    return {
      packageName,
      version,
      description: description.length > 200 ? description.substring(0, 200) + "…" : description,
      publisher,
      officialPublisher: constants.officialPluginPublishers.includes(publisher),
      publishedAt: npmMetadata.time?.[version],
      firstPublishedAt,
      versionCount: Object.keys(npmMetadata.versions).length,
      maintainerCount: (npmMetadata.maintainers ?? []).length,
      repositoryUrl: repositoryRaw ? repositoryRaw.replace(/^git\+/, "") : undefined,
      weeklyDownloads,
      lowAdoption: newPackage || (weeklyDownloads !== undefined && weeklyDownloads < 100),
      npmUrl: `https://www.npmjs.com/package/${packageName}`,
      tarballUrl,
      integrity,
      warnings,
      installedVersion: this.installedVersion(packageName),
    };
  }

  async installPlugin(candidate: PluginInstallCandidate): Promise<void> {
    const packageName = candidate.packageName;
    const pluginsDir = this.nativeService.path.join(this.nativeService.os.homedir(), constants.leappDir, this._pluginDir);

    this.logService.log(new LoggedEntry(`We are ready to install Plugin ${packageName}, please wait...`, this, LogLevel.info, true));

    const tarballBuffer = Buffer.from(await this.http.get(candidate.tarballUrl, { responseType: "arraybuffer" }).toPromise());
    if (candidate.integrity !== undefined) {
      const actual = "sha512-" + this.nativeService.crypto.createHash("sha512").update(tarballBuffer).digest("base64");
      if (actual !== candidate.integrity) {
        throw new LoggedException(
          `${packageName}@${candidate.version}: the downloaded package does not match the registry checksum. Nothing was installed.`,
          this,
          LogLevel.error,
          true
        );
      }
    }
    const tarballPathComponents = candidate.tarballUrl.split("/");
    const tarballFilePath = this.nativeService.path.join(pluginsDir, tarballPathComponents[tarballPathComponents.length - 1]);
    this.nativeService.fs.writeFileSync(tarballFilePath, tarballBuffer);

    const pluginDir = this.nativeService.path.join(pluginsDir, packageName);
    await this.nativeService.fs.remove(pluginDir);
    await this.nativeService.fs.ensureDir(pluginDir);

    await this.nativeService.tar.x({
      file: tarballFilePath,
      strip: 1,
      ["C"]: pluginDir,
    });

    await this.nativeService.fs.remove(tarballFilePath);
    this.logService.log(new LoggedEntry(`Plugin ${packageName} installed correctly.`, this, LogLevel.info, true));
  }

  async requestInstall(
    input: string,
    source: PluginInstallSource,
    confirm: (candidate: PluginInstallCandidate) => Promise<boolean>
  ): Promise<boolean> {
    const packageName = this.parsePluginLink(input);
    if (source === "link" && this._refusedLinks.has(packageName)) {
      this.logService.log(new LoggedEntry(`Plugin install request for ${packageName} ignored: refused earlier in this session`, this, LogLevel.info));
      return false;
    }
    if (this._installRequestPending) {
      this.logService.log(
        new LoggedEntry(`Plugin install request for ${packageName} ignored: another request is waiting for an answer`, this, LogLevel.info)
      );
      return false;
    }
    this._installRequestPending = true;
    try {
      const candidate = await this.inspectPlugin(packageName);
      if (!(await confirm(candidate))) {
        if (source === "link") {
          this._refusedLinks.add(packageName);
        }
        this.logService.log(new LoggedEntry(`Plugin ${packageName} not installed: refused by the user`, this, LogLevel.info));
        return false;
      }
      await this.installPlugin(candidate);
      await this.loadFromPluginDir();
      return true;
    } finally {
      this._installRequestPending = false;
    }
  }

  private async weeklyDownloads(encodedName: string): Promise<number | undefined> {
    try {
      const answer = await this.http.get(`https://api.npmjs.org/downloads/point/last-week/${encodedName}`, { responseType: "json" }).toPromise();
      return typeof answer?.downloads === "number" ? answer.downloads : undefined;
    } catch (_) {
      return undefined;
    }
  }

  private installedVersion(packageName: string): string | undefined {
    const packageJsonPath = this.nativeService.path.join(
      this.nativeService.os.homedir(),
      constants.leappDir,
      this._pluginDir,
      packageName,
      "package.json"
    );
    try {
      if (!this.nativeService.fs.existsSync(packageJsonPath)) {
        return undefined;
      }
      const version = JSON.parse(this.nativeService.fs.readFileSync(packageJsonPath, "utf-8")).version;
      return typeof version === "string" ? version : undefined;
    } catch (_) {
      return undefined;
    }
  }

  private extractMetadata(packageJson: any): IPluginMetadata {
    const errors = [];
    const version = packageJson.version;
    if (!version) {
      errors.push("version");
    }
    const uniqueName = packageJson.name;
    if (!uniqueName) {
      errors.push("name");
    }
    const author = packageJson.author?.name ? packageJson.author.name : packageJson.author;
    if (!author) {
      errors.push("author");
    }
    const description = packageJson.description;
    if (!description) {
      errors.push("description");
    }

    const keywords = packageJson.keywords as string[];
    if (!keywords || keywords.length === 0) {
      errors.push("keywords");
    } else if (!keywords.includes(constants.npmRequiredPluginKeyword)) {
      errors.push(`${constants.npmRequiredPluginKeyword} keyword`);
    }

    const leappPluginConfig = packageJson.leappPlugin;
    if (!leappPluginConfig) {
      errors.push("leappPlugin");
    }

    const supportedSessionTypes = leappPluginConfig?.supportedSessions || [SessionType.anytype];
    for (const sessionType of supportedSessionTypes) {
      if (this.sessionFactory.getCompatibleTypes(sessionType).length === 0) {
        errors.push(`leappPlugin.supportedSessions: ${sessionType} is unsupported`);
      }
    }
    const icon = leappPluginConfig?.icon || "fas fa-puzzle-piece";
    const operatingSystems = [OperatingSystem.mac, OperatingSystem.linux, OperatingSystem.windows];
    const supportedOS = leappPluginConfig?.supportedOS || operatingSystems;
    for (const os of supportedOS) {
      if (!operatingSystems.includes(os)) {
        errors.push(`leappPlugin.supportedOS: ${os} is unsupported`);
      }
    }

    const url = leappPluginConfig?.url;

    if (errors.length) {
      throw new Error(errors.join(", "));
    }

    const pluginStatus = this.repository.getPluginStatus(uniqueName);
    return {
      version,
      active: pluginStatus ? pluginStatus.active : true,
      author,
      description,
      supportedOS,
      supportedSessions: supportedSessionTypes,
      icon,
      keywords,
      uniqueName,
      url,
    };
  }

  private async validatePlugin(
    pluginFilePath: string,
    options: { folders: { include: string[] }; files: { exclude: string[] } },
    pluginName: string
  ): Promise<{ packageJson: string; isPluginValid: boolean }> {
    let packageJson: string;
    try {
      // Hashing file and directory
      const hash = await this._hashElement(pluginFilePath, options);
      if (!hash.children) {
        return { packageJson, isPluginValid: false };
      }
      // If it has children then it is a directory
      if (
        // Required files
        this.nativeService.fs.existsSync(pluginFilePath + "/package.json") &&
        this.nativeService.fs.existsSync(pluginFilePath + "/plugin.js")
      ) {
        const packageJsonContent = this.nativeService.fs.readFileSync(pluginFilePath + "/package.json");
        packageJson = JSON.parse(packageJsonContent);
        if (this.skipPluginValidation()) {
          return { packageJson, isPluginValid: true };
        }

        // Verify signature to enable plugin
        const data = await this.http.get(constants.pluginPortalUrl + `/${pluginName}`, { responseType: "json" }).toPromise();
        if (data.status !== "active") {
          this.logService.log(new LoggedEntry("Plugin not in active state: " + pluginName, this, LogLevel.warn, true));
          return { packageJson, isPluginValid: false };
        }

        const verifyMessage = packageJsonContent + hash.hash;
        const signatureVerified = this.rsaVerifySignatureFromBase64(constants.publicKey, verifyMessage, data.signature);

        if (!signatureVerified) {
          return { packageJson, isPluginValid: false };
        }
      } else {
        this.logService.log(new LoggedEntry(`folder ${pluginFilePath} is not a plugin folder, ignoring...`, this, LogLevel.info, false));
        return { packageJson, isPluginValid: false };
      }
    } catch (error) {
      this.logService.log(new LoggedException(`hashing failed or verification failed: ${error.message}`, this, LogLevel.warn, false));
      return { packageJson, isPluginValid: false };
    }
    return { packageJson, isPluginValid: true };
  }

  private rsaVerifySignatureFromBase64(publicKey, message, signatureBase64): boolean {
    const signature = PluginManagerService.base64Decoding(signatureBase64);
    const verifier = this.nativeService.crypto.createVerify("sha256");
    verifier.update(message);
    verifier.end();
    return verifier.verify(publicKey, signature);
  }

  private skipPluginValidation() {
    return constants.skipPluginValidation;
  }
}
