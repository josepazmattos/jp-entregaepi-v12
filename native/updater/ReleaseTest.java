import java.nio.file.*;
import java.time.Instant;
public final class ReleaseTest {
    public static void main(String[] a) throws Exception {
        Updates.Release r=Updates.verify(Files.readAllBytes(Paths.get(a[0])),Updates.publicKey(),Instant.now().getEpochSecond());
        if(a.length>1)Updates.validatePayload(r,Files.readAllBytes(Paths.get(a[1])));
        System.out.println("VERIFIED "+r.version+" "+r.hash+" "+r.from.size()+" migrations");
    }
}
