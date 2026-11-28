package com.karakaplan.pdfetto;

import android.app.Activity;
import android.net.Uri;
import android.util.Base64;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanner;
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/** Google ML Kit belge tarayıcısı: kenar bulma, otomatik çekim, perspektif düzeltme. */
@CapacitorPlugin(name = "DocScanner")
public class DocScannerPlugin extends Plugin {
    private ActivityResultLauncher<IntentSenderRequest> launcher;
    private PluginCall pending;

    @Override
    public void load() {
        launcher = getActivity().registerForActivityResult(
            new ActivityResultContracts.StartIntentSenderForResult(),
            result -> {
                PluginCall call = pending;
                pending = null;
                if (call == null) return;
                if (result.getResultCode() != Activity.RESULT_OK) {
                    call.reject("İptal edildi", "CANCELED");
                    return;
                }
                GmsDocumentScanningResult r = GmsDocumentScanningResult.fromActivityResultIntent(result.getData());
                if (r == null || r.getPdf() == null) {
                    call.reject("Tarama sonucu alınamadı");
                    return;
                }
                try {
                    byte[] bytes = readAll(r.getPdf().getUri());
                    JSObject o = new JSObject();
                    o.put("pdf", Base64.encodeToString(bytes, Base64.NO_WRAP));
                    o.put("pages", r.getPdf().getPageCount());
                    call.resolve(o);
                } catch (Exception e) {
                    call.reject("Okunamadı: " + e.getMessage());
                }
            });
    }

    @PluginMethod
    public void scan(PluginCall call) {
        int limit = call.getInt("pageLimit", 0);
        boolean gallery = call.getBoolean("gallery", true);
        GmsDocumentScannerOptions.Builder b = new GmsDocumentScannerOptions.Builder()
            .setGalleryImportAllowed(gallery)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_PDF)
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL);
        if (limit > 0) b.setPageLimit(limit);
        GmsDocumentScanner scanner = GmsDocumentScanning.getClient(b.build());
        pending = call;
        scanner.getStartScanIntent(getActivity())
            .addOnSuccessListener(sender -> launcher.launch(new IntentSenderRequest.Builder(sender).build()))
            .addOnFailureListener(e -> {
                pending = null;
                call.reject(e.getMessage() == null ? "Tarayıcı başlatılamadı" : e.getMessage(), "UNAVAILABLE");
            });
    }

    private byte[] readAll(Uri uri) throws Exception {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }
}
