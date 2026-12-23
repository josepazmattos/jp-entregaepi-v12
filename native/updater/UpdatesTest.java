import java.io.IOException;
import java.net.SocketTimeoutException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;

import static java.nio.charset.StandardCharsets.UTF_8;

/** Offline regression tests. No native processes, real releases, registry, or station data. */
public final class UpdatesTest {
    private static final byte[] OLD = bytes("MZ-test-old");
    private static final byte[] NEW = bytes("MZ-test-new");
    private static final byte[] OLD_JAR = bytes("test-jar-old");
    private static final byte[] NEW_JAR = bytes("test-jar-new");
    private static final byte[] CONTROL = bytes("test-only-identity");
    private static final String BUILD = "0123456789abcdef0123456789abcdef01234567";
    private static final long NOW = Instant.now().getEpochSecond();
    private static KeyPair key;
    private static int tests;

    private interface Action { void run() throws Exception; }
    private static byte[] bytes(String s) { return s.getBytes(UTF_8); }
    private static void check(boolean test, String label) {
        if (!test) throw new AssertionError(label);
    }
    private static void test(String label, Action action) throws Exception {
        action.run();
        tests++;
        System.out.println("PASS " + label);
    }
    private static void reject(Action action) throws Exception {
        try { action.run(); }
        catch (IOException expected) { return; }
        throw new AssertionError("Expected rejection");
    }
    private static void file(Path p, byte[] expected) throws Exception {
        check(Arrays.equals(Files.readAllBytes(p), expected), "Unexpected file " + p.getFileName());
    }

    private static Map<String,Object> manifest() throws Exception {
        Map<String,Object> m = new LinkedHashMap<>();
        m.put("product", "jp-biometria/windows-amd64/stable/v1");
        m.put("version", "12.10.2");
        m.put("build", BUILD);
        m.put("sha256", Updates.sha(NEW));
        m.put("size", (long) NEW.length);
        m.put("from", "12.10.1:" + Updates.sha(OLD));
        m.put("issued", NOW - 60);
        m.put("expires", NOW + 3600);
        return m;
    }
    private static byte[] envelope(Map<String,Object> m, boolean invalid) throws Exception {
        byte[] payload = bytes(Json.encode(m));
        Signature signer = Signature.getInstance("SHA256withRSA");
        signer.initSign(key.getPrivate());
        signer.update(payload);
        byte[] signature = signer.sign();
        if (invalid) signature[0] ^= 1;
        Map<String,Object> outer = new LinkedHashMap<>();
        outer.put("payload", Base64.getEncoder().encodeToString(payload));
        outer.put("signature", Base64.getEncoder().encodeToString(signature));
        return bytes(Json.encode(outer));
    }
    private static Updates.Release verify(Map<String,Object> m) throws Exception {
        return Updates.verify(envelope(m, false), key.getPublic(), NOW);
    }
    private static void rejectField(String field, Object value) throws Exception {
        Map<String,Object> m = manifest();
        m.put(field, value);
        byte[] signed = envelope(m, false);
        reject(() -> Updates.verify(signed, key.getPublic(), NOW));
    }

    private enum Outcome { SUCCESS, FAIL, ERROR, BAD_COPY }
    private static final class PC implements Updates.Station, AutoCloseable {
        final Path dir, exe, jar, floor;
        int busyAt, probes, downloads, installs, restores;
        boolean offline, concurrentInstall;
        byte[] payload = NEW.clone();
        Outcome outcome = Outcome.SUCCESS;
        PC() throws Exception {
            dir = Files.createTempDirectory("jp-test-");
            exe = dir.resolve(Updates.EXE);
            jar = dir.resolve(Updates.AGENT);
            floor = dir.resolve("update.version");
            Files.write(exe, OLD);
            Files.write(jar, OLD_JAR);
            Files.write(dir.resolve("control.key"), CONTROL);
        }
        public boolean busy() { return ++probes == busyAt; }
        public byte[] download(String url, int size) throws Exception {
            downloads++;
            check(url.equals("https://www.jptreinamentos.com.br/EntregaEPI/updates/12.10.2-unico1/JP-Biometria-Reparador-12.10.2.exe"), "download path");
            check(size == NEW.length, "signed size");
            if (offline) throw new SocketTimeoutException("simulated HTTP unavailable");
            if (concurrentInstall) Files.write(exe, bytes("other-install"));
            return payload;
        }
        public boolean install(Path installer, Updates.Release r) throws Exception {
            installs++;
            check(installer.getParent().getParent().equals(dir), "staging outside private directory");
            file(installer, NEW);
            file(dir.resolve("JP-Versao-Anterior").resolve(Updates.EXE), OLD);
            file(dir.resolve("JP-Versao-Anterior").resolve(Updates.AGENT), OLD_JAR);
            Files.write(exe, outcome == Outcome.BAD_COPY ? bytes("wrong copy") : NEW);
            Files.write(jar, NEW_JAR);
            if (outcome == Outcome.ERROR) throw new IOException("simulated installer failure");
            return outcome != Outcome.FAIL;
        }
        public void restoreStartup() { restores++; }
        void unchanged() throws Exception {
            file(exe, OLD);
            file(jar, OLD_JAR);
            check(!Files.exists(floor), "version advanced without success");
        }
        void calls(int expectedDownloads, int expectedInstalls) {
            check(downloads == expectedDownloads && installs == expectedInstalls && restores == expectedInstalls,
                  "unexpected call counts " + downloads + "/" + installs + "/" + restores);
        }
        public void close() throws IOException {
            try {
                check(Arrays.equals(Files.readAllBytes(dir.resolve("control.key")), CONTROL), "station identity changed");
                try (DirectoryStream<Path> paths = Files.newDirectoryStream(dir)) {
                    for (Path path : paths) {
                        String name = path.getFileName().toString();
                        check(!name.startsWith("jp-release-") && !name.endsWith(".tmp"), "staging left on disk");
                    }
                }
            } finally { remove(dir); }
        }
        private static void remove(Path path) throws IOException {
            if (Files.isDirectory(path, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                try (DirectoryStream<Path> children = Files.newDirectoryStream(path)) {
                    for (Path child : children) remove(child);
                }
            }
            Files.delete(path);
        }
    }

    public static void main(String[] args) throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        key = generator.generateKeyPair();
        final Updates.Release r = verify(manifest());
        test("valid envelope", () -> {
            check(r.version.equals("12.10.2") && r.build.equals(BUILD) && r.hash.equals(Updates.sha(NEW)), "release identity");
            check(r.from.contains(Updates.sha(OLD)), "upgrade origin");
        });
        test("bad signature", () -> {
            byte[] data = envelope(manifest(), true);
            reject(() -> Updates.verify(data, key.getPublic(), NOW));
        });
        test("expired at boundary", () -> rejectField("expires", NOW));
        test("issued beyond clock skew", () -> {
            rejectField("issued", NOW + 301);
            rejectField("expires", NOW + 367L * 86400);
        });
        test("wrong product, size, hash or extra URL", () -> {
            rejectField("product", "unrelated");
            rejectField("size", (long) Updates.MAX + 1);
            rejectField("size", 0L);
            rejectField("sha256", "not-a-digest");
            rejectField("url", "https://example.invalid/");
        });
        test("numeric version ordering and malformed releases", () -> {
            check(Updates.number("12.10.10") > Updates.number("12.10.9"), "patch order");
            check(Updates.number("12.10.1") > Updates.number("12.9.999"), "minor order");
            check(Updates.number("13.0.0") > Updates.number("12.999.999"), "major order");
            for (String v : new String[]{"12.10.0-bio1","12.10.0-bio2","12.10.2-rc","12.10","12.010.2","12.10.2.1","13.x.1","",null}) {
                reject(() -> Updates.number(v));
            }
            rejectField("version", "12.10.0");
        });
        test("reject self, duplicate and newer sources", () -> {
            String old = Updates.sha(OLD);
            rejectField("from", "12.10.2:" + old);
            rejectField("from", "12.10.3:" + old);
            rejectField("from", "12.10.1:" + r.hash);
            rejectField("from", "12.10.1:" + old + ",12.10.0:" + old);
        });
        test("unknown installed hash does not trigger download", () -> {
            try (PC pc = new PC()) {
                byte[] other = bytes("unknown");
                Files.write(pc.exe, other);
                check(Updates.apply(pc.dir, pc, r).equals("VERSAO_NAO_APLICAVEL"), "unknown installation");
                file(pc.exe, other); file(pc.jar, OLD_JAR); pc.calls(0, 0);
            }
        });
        test("persisted floor blocks equal or older releases", () -> {
            for (String floor : new String[]{"12.10.2","12.10.10","13.0.0"}) {
                try (PC pc = new PC()) {
                    Files.write(pc.floor, bytes(floor));
                    check(Updates.apply(pc.dir, pc, r).equals("VERSAO_NAO_APLICAVEL"), "downgrade " + floor);
                    file(pc.floor, bytes(floor)); file(pc.exe, OLD); file(pc.jar, OLD_JAR); pc.calls(0, 0);
                }
            }
        });
        test("timeout keeps original files", () -> {
            try (PC pc = new PC()) {
                pc.offline = true;
                reject(() -> Updates.apply(pc.dir, pc, r));
                pc.unchanged(); pc.calls(1, 0);
            }
        });
        test("truncated and tampered downloads never install", () -> {
            for (byte[] bad : new byte[][]{bytes("MZ-test-neX"),bytes("MZ"),bytes("XX-test-new")}) {
                try (PC pc = new PC()) {
                    pc.payload = bad;
                    reject(() -> Updates.apply(pc.dir, pc, r));
                    pc.unchanged(); pc.calls(1, 0);
                }
            }
        });
        for (final int when : new int[]{1,2}) {
            test("busy on check " + when, () -> {
                try (PC pc = new PC()) {
                    pc.busyAt = when;
                    check(Updates.apply(pc.dir, pc, r).equals("ADIADO_EM_USO"), "busy");
                    pc.unchanged(); pc.calls(when - 1, 0);
                }
            });
        }
        test("concurrent replacement is preserved", () -> {
            try (PC pc = new PC()) {
                pc.concurrentInstall = true;
                reject(() -> Updates.apply(pc.dir, pc, r));
                file(pc.exe, bytes("other-install")); file(pc.jar, OLD_JAR); pc.calls(1, 0);
            }
        });
        for (final Outcome failure : new Outcome[]{Outcome.FAIL, Outcome.ERROR, Outcome.BAD_COPY}) {
            test("rollback both files after " + failure, () -> {
                try (PC pc = new PC()) {
                    pc.outcome = failure;
                    if (failure == Outcome.ERROR) reject(() -> Updates.apply(pc.dir, pc, r));
                    else check(Updates.apply(pc.dir, pc, r).equals("VERIFICAR_INSTALACAO"), "failure status");
                    pc.unchanged(); pc.calls(1, 1);
                }
            });
        }
        test("success, durable floor and no repeat", () -> {
            try (PC pc = new PC()) {
                check(Updates.apply(pc.dir, pc, r).equals("INSTALADO"), "installation");
                file(pc.exe, NEW); file(pc.jar, NEW_JAR); file(pc.floor, bytes(r.version));
                check(Updates.apply(pc.dir, pc, r).equals("ATUALIZADO"), "second invocation");
                pc.calls(1, 1);
                file(pc.dir.resolve("JP-Versao-Anterior").resolve(Updates.EXE), OLD);
                file(pc.dir.resolve("JP-Versao-Anterior").resolve(Updates.AGENT), OLD_JAR);
            }
        });
        System.out.println(tests + " updater cases passed (offline, synthetic station)");
    }
}
