import java.io.*;
import java.net.*;
import java.nio.channels.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;
import static java.nio.file.StandardCopyOption.*;

/** JP Biometria updates for the current Windows user. No credentials, fingerprint or device data leave the PC. */
final class Updates {
    static final String ORIGIN="https://www.jptreinamentos.com.br/EntregaEPI/updates/";
    static final String CHANNEL=ORIGIN+"jp-biometria/stable-v1.json";
    static final int MAX=24*1024*1024;
    static final String EXE="JPBiometria.exe", AGENT="JPBiometriaAgent.jar";
    static void require(boolean valid) throws IOException { if(!valid) throw new IOException("JP_UPDATE_INVALID"); }
    static final class Release {
        final String version,hash,build;
        final int size;
        final Set<String> from;
        final long expires;
        Release(Map<String,Object> fields,long now) throws Exception {
            require(fields.size()==8 && "jp-biometria/windows-amd64/stable/v1".equals(fields.get("product")));
            version=(String)fields.get("version");
            require(number(version)>=number("12.10.1"));
            hash=(String)fields.get("sha256"); build=(String)fields.get("build");
            require(hash.matches("[0-9a-f]{64}")&&build.matches("[0-9a-f]{40}"));
            long n=(Long)fields.get("size");
            require(n>0&&n<=MAX); size=(int)n;
            long issued=(Long)fields.get("issued"); expires=(Long)fields.get("expires");
            require(issued>0&&issued<=now+300&&expires>issued&&expires>now&&expires-issued<=366L*86400);
            from=new HashSet<>();
            for(String s:((String)fields.get("from")).split(",",-1)){
                String[] item=s.split(":",-1);
                require(item.length==2 && item[1].matches("[0-9a-f]{64}") && !item[1].equals(hash));
                require(number(item[0])<number(version)&&from.add(item[1]));
            }
        }
        String address(){
            return ORIGIN+version+"-unico1/JP-Biometria-Reparador-"+version+".exe";
        }
    }
    static long number(String s) throws Exception {
        require(s!=null&&s.matches("(0|[1-9][0-9]{0,2})(\\.(0|[1-9][0-9]{0,2})){2}"));
        long x=0;for(String a:s.split("\\.")) x=x*1000+Integer.parseInt(a);return x;
    }
    static String sha(byte[] data) throws Exception {
        StringBuilder out=new StringBuilder();
        for(byte b:MessageDigest.getInstance("SHA-256").digest(data))out.append(String.format(Locale.ROOT,"%02x",b&255));
        return out.toString();
    }
    static byte[] read(InputStream in,int limit) throws Exception {
        try(InputStream input=in; ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[32768]; int n;
            while((n=input.read(buf))!=-1){require(out.size()+n<=limit);out.write(buf,0,n);}
            return out.toByteArray();
        }
    }
    static byte[] file(Path path,int limit) throws Exception {
        require(Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)&&Files.size(path)<=limit);
        return read(Files.newInputStream(path),limit);
    }
    static void atomic(Path target,byte[] data) throws Exception {
        Path temp=Files.createTempFile(target.getParent(),"jp-update-",".tmp");
        try {
            Files.write(temp,data);
            try(FileChannel out=FileChannel.open(temp,StandardOpenOption.WRITE)){out.force(true);}
            Files.move(temp,target,ATOMIC_MOVE,REPLACE_EXISTING);
        } finally {Files.deleteIfExists(temp);}
    }
    static byte[] https(String address,int max) throws Exception {
        require(address.startsWith(ORIGIN));
        HttpsURLConnection c=(HttpsURLConnection)new URL(address).openConnection();
        c.setInstanceFollowRedirects(false); c.setUseCaches(false);
        c.setConnectTimeout(4000); c.setReadTimeout(6500);
        c.setRequestProperty("Accept-Encoding","identity");
        try {
            require(c.getResponseCode()==200 && c.getContentLengthLong()<=max);
            return read(c.getInputStream(),max);
        } finally {c.disconnect();}
    }
    static PublicKey publicKey() throws Exception {
        byte[] key=read(Updates.class.getResourceAsStream("/jp-release.der"),1024);
        return KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(key));
    }
    static Release verify(byte[] envelope,PublicKey key,long now) throws Exception {
        require(envelope.length<16384);
        Map<String,Object> signed=Json.object(new String(envelope,StandardCharsets.UTF_8));
        require(signed.size()==2);
        byte[] data=Base64.getDecoder().decode((String)signed.get("payload"));
        byte[] sig=Base64.getDecoder().decode((String)signed.get("signature"));
        Signature v=Signature.getInstance("SHA256withRSA");
        v.initVerify(key);v.update(data);require(v.verify(sig));
        return new Release(Json.object(new String(data,StandardCharsets.UTF_8)),now);
    }
    interface Station {
        boolean busy() throws Exception;
        byte[] download(String url,int size) throws Exception;
        boolean install(Path file,Release release) throws Exception;
        void restoreStartup() throws Exception;
    }
    static boolean eligible(Release r,String current,long floor) throws Exception {
        return number(r.version)>floor && !current.equals(r.hash)&&r.from.contains(current);
    }
    static void validatePayload(Release r,byte[] bytes) throws Exception {
        require(bytes.length==r.size&&bytes.length>2&&bytes[0]=='M'&&bytes[1]=='Z'&&sha(bytes).equals(r.hash));
    }
    static String apply(Path dir,Station pc,Release r) throws Exception {
        Path exe=dir.resolve(EXE),jar=dir.resolve(AGENT),floorFile=dir.resolve("update.version");
        byte[] old=file(exe,MAX);
        String digest=sha(old);
        if(digest.equals(r.hash))return "ATUALIZADO";
        long floor=Files.exists(floorFile)?number(new String(file(floorFile,32),StandardCharsets.US_ASCII)):0;
        if(!eligible(r,digest,floor))return "VERSAO_NAO_APLICAVEL";
        if(pc.busy())return "ADIADO_EM_USO";
        byte[] payload=pc.download(r.address(),r.size);
        validatePayload(r,payload);
        byte[] agent=file(jar,MAX);
        Path backup=dir.resolve("JP-Versao-Anterior");Files.createDirectories(backup);
        require(!Files.isSymbolicLink(backup)&&Files.isSameFile(backup.toRealPath().getParent(),dir));
        atomic(backup.resolve(EXE),old);atomic(backup.resolve(AGENT),agent);
        Path installer=Files.createTempDirectory(dir,"jp-release-").resolve("JP-Biometria-Reparador.exe");
        try {
            atomic(installer,payload);
            validatePayload(r,file(installer,r.size));
            require(Instant.now().getEpochSecond()<r.expires&&digest.equals(sha(file(exe,MAX)))&&Arrays.equals(file(jar,MAX),agent));
            if(pc.busy())return "ADIADO_EM_USO";
            boolean ok=false;
            try {
                ok=pc.install(installer,r)&&sha(file(exe,MAX)).equals(r.hash)&&Files.isRegularFile(jar);
            } finally {
                try {
                    if(ok)atomic(floorFile,r.version.getBytes(StandardCharsets.US_ASCII));
                    else if(!pc.busy()){
                        atomic(exe,old);atomic(jar,agent);
                    }
                } finally {pc.restoreStartup();}
            }
            return ok?"INSTALADO":"VERIFICAR_INSTALACAO";
        } finally {
            try{Files.deleteIfExists(installer);Files.deleteIfExists(installer.getParent());}catch(IOException inUse){/* Windows still owns the installer. */}
        }
    }
}
