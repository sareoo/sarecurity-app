package uk.sarecurity.feed;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;

/**
 * Detects whether the phone is projecting to a car head unit (Android Auto or Android
 * Automotive OS). Mirrors androidx.car.app.connection.CarConnection without pulling in the
 * Car App Library: it queries the car host's content provider directly. The matching
 * &lt;queries&gt; entry in AndroidManifest.xml is required on Android 11+.
 */
final class CarConnection {
    private static final String AUTHORITY = "androidx.car.app.connection";
    private static final String STATE_COLUMN = "CarConnectionState";
    private static final Uri URI = new Uri.Builder().scheme("content").authority(AUTHORITY).build();

    static final int NOT_CONNECTED = 0;
    static final int NATIVE = 1;      // Android Automotive OS
    static final int PROJECTION = 2;  // Android Auto projected from the phone

    private CarConnection() {}

    static int getConnectionType(Context context) {
        try (Cursor c = context.getContentResolver().query(URI, new String[]{STATE_COLUMN}, null, null, null)) {
            if (c == null) return NOT_CONNECTED;
            int col = c.getColumnIndex(STATE_COLUMN);
            if (col < 0 || !c.moveToFirst()) return NOT_CONNECTED;
            return c.getInt(col);
        } catch (Exception e) {
            // Provider missing, not visible or a transient failure: treat as not connected.
            return NOT_CONNECTED;
        }
    }

    static boolean isCarConnected(Context context) {
        return getConnectionType(context) != NOT_CONNECTED;
    }
}
