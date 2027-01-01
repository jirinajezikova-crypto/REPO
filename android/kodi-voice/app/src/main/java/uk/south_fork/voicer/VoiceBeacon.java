package uk.south_fork.voicer;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.os.SystemClock;
import android.view.View;

/** Compact status artwork. The text status next to it is the accessible source of truth. */
final class VoiceBeacon extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private Shader glow;
    private boolean listening;
    private boolean active;

    VoiceBeacon(Context context) {
        super(context);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    void update(boolean active, boolean listening) {
        if (this.active == active && this.listening == listening) return;
        this.active = active;
        this.listening = listening;
        invalidate();
    }

    @Override protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        float radius = Math.min(w, h) * .47f;
        if (radius > 0) glow = new RadialGradient(w * .5f, h * .5f, radius,
                new int[]{0x80FFB65F, 0x30E89335, 0x00E89335}, null, Shader.TileMode.CLAMP);
    }

    @Override protected void onVisibilityChanged(View changed, int visibility) {
        super.onVisibilityChanged(changed, visibility);
        if (visibility == VISIBLE) invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        float x = getWidth() * .5f, y = getHeight() * .5f;
        float unit = Math.min(getWidth(), getHeight()) / 100f;
        boolean animated = active && ValueAnimator.areAnimatorsEnabled() && isShown();
        double phase = animated ? (SystemClock.uptimeMillis() % 2400) / 2400d * Math.PI * 2 : 0;
        paint.setStyle(Paint.Style.FILL);
        paint.setShader(glow);
        canvas.drawCircle(x, y, 47 * unit, paint);
        paint.setShader(null);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(unit);
        paint.setColor(active ? 0xAAFFB65F : 0x65CC9659);
        canvas.drawCircle(x, y, (35 + (float) Math.sin(phase) * (animated ? 2 : 0)) * unit, paint);
        paint.setColor(0x46FFC579);
        canvas.drawCircle(x, y, 41 * unit, paint);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0xFFFFBF70);
        for (int i = 0; i < 7; i++) {
            float cx = x + (i - 3) * 7 * unit;
            float envelope = 1 - Math.abs(i - 3) * .19f;
            float wave = listening ? (float) (.55 + .24 * Math.sin(phase * 2 + i * .9)) : .48f;
            float height = (5 + 28 * envelope * wave) * unit;
            canvas.drawRoundRect(cx - 2 * unit, y - height, cx + 2 * unit, y + height,
                    2 * unit, 2 * unit, paint);
        }
        if (animated) postInvalidateOnAnimation();
    }
}
