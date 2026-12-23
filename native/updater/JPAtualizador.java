import java.io.*;
import java.net.*;
import java.nio.channels.*;
import java.nio.charset.*;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Per-user opt-in. This delegates normal startup to JPBiometria.exe and does not create a system service. */
public final class JPAtualizador implements Updates.Station {
    static final String RUN="Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    static final String JAR="JP-Atualizador.jar";
    final Path dir,exe,installed,javaw,reg,source;
    private Process pending;

    JPAtualizador() throws Exception {
        Updates.require(System.getProperty("os.name").startsWith("Windows"));
        dir=Paths.get(System.getenv("LOCALAPPDATA"),"JP","Biometria");
        Updates.require(dir.isAbsolute()&&Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS));
        installed=dir.resolve(JAR);
        exe=dir.resolve(Updates.EXE);
        reg=Paths.get(System.getenv("SystemRoot"),"System32","reg.exe");
        javaw=Paths.get(System.getProperty("java.home"),"bin","javaw.exe");
        source=Paths.get(JPAtualizador.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        for(Path p:Arrays.asList(exe,javaw,reg,source,dir.resolve(Updates.AGENT),dir.resolve("control.key")))
            Updates.require(p.isAbsolute()&&Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS));
    }
    private static String quote(Path p){ return "\""+p+"\""; }
    String command(boolean enabled){
        return enabled?quote(javaw)+" -jar "+quote(installed)+" --start":quote(exe)+" --start";
    }
    byte[] registry(String... args) throws Exception {
        ArrayList<String> cmd=new ArrayList<>();cmd.add(reg.toString());Collections.addAll(cmd,args);
        Process p=new ProcessBuilder(cmd).directory(dir.toFile()).redirectErrorStream(true).start();
        Updates.require(p.waitFor(8,TimeUnit.SECONDS)&&p.exitValue()==0);
        return Updates.read(p.getInputStream(),16384);
    }
    boolean enabled() throws Exception {
        byte[] raw=registry("query","HKCU\\"+RUN,"/v","JPBiometria");
        for(String encoding:new String[]{Charset.defaultCharset().name(),"UTF-8","IBM850","IBM437","windows-1252"}){
          if(!Charset.isSupported(encoding))continue;
          String output=new String(raw,Charset.forName(encoding));
          for(String line:output.split("\\r?\\n")){
            int index=line.indexOf("REG_SZ");if(index<0)continue;
            String value=line.substring(index+6).trim();
            if(value.equalsIgnoreCase(command(true)))return true;
            if(value.equalsIgnoreCase(command(false)))return false;
          }
        }
        throw new IOException("INICIALIZACAO_PERSONALIZADA");
    }
    void register(boolean update) throws Exception {
        if(enabled()==update)return;
        String cmd=command(update);
        Updates.require(cmd.length()<=260&&!cmd.contains("\n")&&!cmd.contains("\r"));
        // Import one string only, in HKCU. Preserve Unicode and embedded quotes on Windows.
        String data="\ufeffWindows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\"+RUN+"]\r\n\"JPBiometria\"=\""
                +cmd.replace("\\","\\\\").replace("\"","\\\"")+"\"\r\n";
        Path tmp=Files.createTempFile(dir,"jp-inicio-",".reg");
        try{
            Files.write(tmp,data.getBytes(StandardCharsets.UTF_16LE));
            registry("import",tmp.toString());
            Updates.require(enabled()==update);
        }finally{Files.deleteIfExists(tmp);}
    }
    public void restoreStartup() throws Exception { register(true); }
    public boolean busy() {
        if(pending!=null&&pending.isAlive())return true;
        // Defer even on an unknown listener. Never call /shutdown or interrupt a capture.
        for(int port=8789;port<=8799;port++){
            try(Socket socket=new Socket()){
                socket.connect(new InetSocketAddress("127.0.0.1",port),250);return true;
            }catch(ConnectException|SocketTimeoutException unused){/* no listener */}
            catch(IOException uncertain){return true;}
        }
        return false;
    }
    public byte[] download(String url,int size) throws Exception { return Updates.https(url,size); }
    public boolean install(Path path,Updates.Release r) throws Exception {
        if(busy())return false;
        pending=new ProcessBuilder(path.toString(),"--install-quiet").directory(dir.toFile()).redirectErrorStream(true).start();
        if(!pending.waitFor(240,TimeUnit.SECONDS)||pending.exitValue()!=0)return false;
        String output=new String(Updates.read(pending.getInputStream(),8192),StandardCharsets.UTF_8).trim();
        Map<String,Object> receipt=Json.object(output);
        // The JP installer reports success only after an authenticated /control handshake.
        return Boolean.TRUE.equals(receipt.get("ok"))&&r.version.equals(receipt.get("version"))&&r.build.equals(receipt.get("buildSha"));
    }
    void status(String code) throws Exception {
        String line=Instant.now()+" "+code+"\r\n";
        Updates.atomic(dir.resolve("atualizacao.txt"),line.getBytes(StandardCharsets.UTF_8));
    }
    String check() throws Exception {
        byte[] response=download(Updates.CHANNEL,16384);
        Updates.Release r=Updates.verify(response,Updates.publicKey(),Instant.now().getEpochSecond());
        return Updates.apply(dir,this,r);
    }
    void run(String mode) throws Exception {
        if("--start".equals(mode))Updates.require(Files.isSameFile(source,installed));
        try(FileChannel file=FileChannel.open(dir.resolve("update.lock"),StandardOpenOption.WRITE,StandardOpenOption.CREATE);
            FileLock lock=file.tryLock()){
            if(lock==null){Updates.require("--start".equals(mode));return;}
            if("--disable".equals(mode)){
                register(false);status("DESATIVADO");
                if(Files.exists(installed)&&!Files.isSameFile(source,installed)&&Arrays.equals(Updates.file(source,512000),Updates.file(installed,512000)))
                    Files.delete(installed);
                return;
            }
            if("--enable".equals(mode)){
                enabled();Updates.publicKey();
                Updates.require(command(true).length()<=260);
                if(!source.equals(installed))Updates.atomic(installed,Updates.file(source,512000));
                register(true);
            } else Updates.require("--start".equals(mode));
            String code;
            try{code=check();}catch(Exception retry){code="PENDENTE_PROXIMO_LOGIN";}
            try{status(code);}catch(IOException ignored){/* logging must never prevent normal startup */}
            if(!"INSTALADO".equals(code)&&"--start".equals(mode))startAgent();
        }
    }
    void startAgent() throws IOException {
        if(pending==null||!pending.isAlive())
            new ProcessBuilder(exe.toString(),"--start").directory(dir.toFile()).start();
    }
    public static void main(String[] args){
        if(args.length!=1||!Arrays.asList("--start","--enable","--disable").contains(args[0]))System.exit(2);
        JPAtualizador app=null;
        try{app=new JPAtualizador();app.run(args[0]);}
        catch(Exception failure){
            if("--start".equals(args[0])&&app!=null){
                try{app.startAgent();}catch(Exception ignored){}
            }
            System.exit(1);
        }
    }
}
