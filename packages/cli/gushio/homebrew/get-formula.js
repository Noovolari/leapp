module.exports = (version, tarballUrl, tarballSha256) => `class LeappCli < Formula
  desc "Install Leapp CLI"
  homepage "https://leapp.cloud"
  version "${version}"
  url "${tarballUrl}"
  sha256 "${tarballSha256}"

  depends_on "node"

  uses_from_macos "python" => :build

  on_linux do
    depends_on "pkgconf" => :build
    depends_on "python-setuptools" => :build
    depends_on "glib"
    depends_on "libsecret"
  end

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink Dir["#{libexec}/bin/*"]

    # Homebrew installs with --ignore-scripts, so keytar's native addon has to be built here
    cd libexec/"lib/node_modules/@noovolari/leapp-cli/node_modules/keytar" do
      system "npm", "run", "build"
    end
  end

  test do
    system bin/"leapp", "version"
  end
end`
