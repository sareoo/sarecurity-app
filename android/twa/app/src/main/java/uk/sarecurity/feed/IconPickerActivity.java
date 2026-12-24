package uk.sarecurity.feed;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.widget.Button;
import android.widget.GridLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.HashMap;
import java.util.Map;

/**
 * Lets the user pick any of the built-in Sarecurity launcher icons. Each option is an
 * activity-alias of SarecurityLauncherActivity; picking one enables that alias and disables
 * the others, which updates the icon on the home screen and in the app drawer.
 *
 * Opened from the web app's "Change app icon" link (sarecurity://icon) or from the
 * long-press "Change app icon" launcher shortcut.
 */
public class IconPickerActivity extends Activity {
    private final Map<String, View> cells = new HashMap<>();
    private String selected;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        selected = AppIcons.current(this);
        setContentView(buildView());
        refreshSelection();
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private Drawable cellBackground(boolean on) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(on ? Color.parseColor("#23324D") : Color.parseColor("#1C2029"));
        g.setCornerRadius(dp(16));
        g.setStroke(dp(on ? 2 : 1), Color.parseColor(on ? "#4F8CFF" : "#2C3340"));
        return g;
    }

    private Drawable iconFor(AppIcons.Option option) {
        try {
            ComponentName component = option.component(this);
            Drawable d = getPackageManager().getActivityIcon(component);
            if (d != null) return d;
        } catch (Exception ignored) {}
        try {
            return getDrawable(option.iconRes);
        } catch (Exception e) {
            return null;
        }
    }

    private View buildView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#15171C"));
        scroll.setFillViewport(true);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(18), dp(28), dp(18), dp(24));
        scroll.addView(root);

        TextView title = new TextView(this);
        title.setText(R.string.icon_title);
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(title);

        TextView help = new TextView(this);
        help.setText(R.string.icon_help);
        help.setTextColor(Color.parseColor("#B8BEC9"));
        help.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        help.setLineSpacing(0, 1.12f);
        help.setPadding(0, dp(8), 0, dp(16));
        root.addView(help);

        GridLayout grid = new GridLayout(this);
        grid.setColumnCount(3);
        grid.setAlignmentMode(GridLayout.ALIGN_BOUNDS);
        grid.setUseDefaultMargins(false);
        root.addView(grid, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        for (final AppIcons.Option option : AppIcons.OPTIONS) {
            final String label = getString(option.labelRes);
            LinearLayout cell = new LinearLayout(this);
            cell.setOrientation(LinearLayout.VERTICAL);
            cell.setGravity(Gravity.CENTER_HORIZONTAL);
            cell.setPadding(dp(6), dp(12), dp(6), dp(10));
            cell.setBackground(cellBackground(false));
            cell.setClickable(true);
            cell.setFocusable(true);
            cell.setContentDescription(label);
            cell.setOnClickListener(v -> choose(option));

            ImageView image = new ImageView(this);
            image.setImageDrawable(iconFor(option));
            image.setScaleType(ImageView.ScaleType.FIT_CENTER);
            image.setClipToOutline(true);
            image.setOutlineProvider(new ViewOutlineProvider() {
                @Override
                public void getOutline(View view, Outline outline) {
                    outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), dp(13));
                }
            });
            LinearLayout.LayoutParams imageLp = new LinearLayout.LayoutParams(dp(58), dp(58));
            cell.addView(image, imageLp);

            TextView name = new TextView(this);
            name.setText(label);
            name.setTextColor(Color.parseColor("#E8EBF0"));
            name.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            name.setGravity(Gravity.CENTER);
            name.setMaxLines(2);
            name.setPadding(0, dp(7), 0, 0);
            cell.addView(name);

            GridLayout.LayoutParams lp = new GridLayout.LayoutParams();
            lp.width = 0;
            lp.height = ViewGroup.LayoutParams.WRAP_CONTENT;
            lp.columnSpec = GridLayout.spec(GridLayout.UNDEFINED, 1f);
            lp.setMargins(dp(4), dp(4), dp(4), dp(4));
            grid.addView(cell, lp);
            cells.put(option.id, cell);
        }

        TextView note = new TextView(this);
        note.setText(R.string.icon_note);
        note.setTextColor(Color.parseColor("#8C94A3"));
        note.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        note.setLineSpacing(0, 1.1f);
        note.setPadding(0, dp(14), 0, dp(8));
        root.addView(note);

        Button done = new Button(this);
        done.setText(R.string.icon_done);
        done.setTextColor(Color.WHITE);
        done.setAllCaps(false);
        done.setOnClickListener(v -> finish());
        LinearLayout.LayoutParams doneLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        doneLp.topMargin = dp(8);
        root.addView(done, doneLp);

        return scroll;
    }

    private void refreshSelection() {
        for (Map.Entry<String, View> entry : cells.entrySet()) {
            boolean on = entry.getKey().equals(selected);
            View cell = entry.getValue();
            cell.setBackground(cellBackground(on));
            cell.setSelected(on);
            cell.setAlpha(on ? 1f : 0.94f);
        }
    }

    private void choose(AppIcons.Option option) {
        AppIcons.Option applied = AppIcons.apply(this, option.id);
        selected = applied.id;
        refreshSelection();
        Toast.makeText(this, getString(R.string.icon_changed, getString(applied.labelRes)), Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }
}
