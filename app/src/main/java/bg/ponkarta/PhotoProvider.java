package bg.ponkarta;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;

/**
 * Малък доставчик на файлове от временната папка на приложението:
 *   camera/ — тук приложението за камера записва направената снимка;
 *   update/ — тук се сваля новата версия, за да я отвори инсталаторът на Android.
 */
public class PhotoProvider extends ContentProvider {

    private static final String[] DIRS = {"camera", "update"};

    static String authority(Context c) {
        return c.getPackageName() + ".photos";
    }

    static Uri uriFor(Context c, File f) {
        return uriFor(c, "camera", f.getName());
    }

    static Uri uriFor(Context c, String dir, String name) {
        return new Uri.Builder().scheme("content").authority(authority(c)).appendPath(dir).appendPath(name).build();
    }

    private File fileFor(Uri uri) throws FileNotFoundException {
        List<String> seg = uri.getPathSegments();
        if (getContext() == null || seg == null || seg.isEmpty() || seg.size() > 2) throw new FileNotFoundException("Invalid uri");
        String dir = seg.size() == 2 ? seg.get(0) : "camera";
        String name = seg.get(seg.size() - 1);
        boolean okDir = false;
        for (String d : DIRS) if (d.equals(dir)) okDir = true;
        if (!okDir || name == null || name.contains("/") || name.contains("..")) throw new FileNotFoundException("Invalid uri");
        return new File(new File(getContext().getCacheDir(), dir), name);
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = fileFor(uri);
        File dir = f.getParentFile();
        //noinspection ResultOfMethodCallIgnored
        if (dir != null) dir.mkdirs();
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File f;
        try {
            f = fileFor(uri);
        } catch (FileNotFoundException e) {
            return null;
        }
        String[] cols = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor c = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
            else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
            else row[i] = null;
        }
        c.addRow(row);
        return c;
    }

    @Override
    public String getType(Uri uri) {
        String last = uri.getLastPathSegment();
        if (last != null && last.endsWith(".apk")) return "application/vnd.android.package-archive";
        return "image/jpeg";
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
