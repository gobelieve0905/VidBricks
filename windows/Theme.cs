using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

// All dimensions are logical pixels at 96 DPI. Only the project list scrolls.
internal static class Theme
{
    internal static readonly Color Paper = Color.White;
    internal static readonly Color Row = Color.FromArgb(246, 247, 249);
    internal static readonly Color Ink = Color.FromArgb(34, 38, 45);
    internal static readonly Color Muted = Color.FromArgb(91, 100, 115);
    internal static readonly Color Blue = Color.FromArgb(53, 93, 229);
    internal static readonly Color Line = Color.FromArgb(225, 228, 234);
    static readonly Color Soft = Color.FromArgb(241, 242, 245);
    static readonly Color Hover = Color.FromArgb(231, 237, 255);
    // A Windows installation without the Simplified Chinese language pack
    // may silently substitute a font that cannot display project names.
    internal static readonly string BodyFamily=ChooseBodyFamily();
    static string ChooseBodyFamily()
    {
        foreach(string name in new[]{"Microsoft YaHei UI","Microsoft YaHei","DengXian","Noto Sans CJK SC","Noto Sans SC","SimSun","PingFang SC","Arial Unicode MS"}) {
            try {
                using(var family=new FontFamily(name)) {
                    if(family.IsStyleAvailable(FontStyle.Regular)) return family.Name;
                }
            } catch(ArgumentException) { }
        }
        return SystemFonts.MessageBoxFont.Name;
    }
    internal static float Scale = 1;
    internal static void UseScreenScale()
    {
        using(var g=Graphics.FromHwnd(IntPtr.Zero)) Scale=g.DpiX/96f;
    }
    internal static int Px(int value) { return (int)Math.Round(value * Scale); }
    internal static Rectangle Box(int x, int y, int w, int h)
    {
        return new Rectangle(Px(x), Px(y), Px(w), Px(h));
    }

    internal static void Prepare(Graphics g)
    {
        g.ScaleTransform(Scale, Scale);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
    }

    static GraphicsPath Round(float x, float y, float w, float h, float r)
    {
        var p = new GraphicsPath();
        float d = r * 2;
        p.AddArc(x,y,d,d,180,90);
        p.AddArc(x+w-d,y,d,d,270,90);
        p.AddArc(x+w-d,y+h-d,d,d,0,90);
        p.AddArc(x,y+h-d,d,d,90,90);
        p.CloseFigure();
        return p;
    }

    static void Fill(Graphics g, Color color, float x, float y, float w, float h, float r)
    {
        using (var shape = Round(x,y,w,h,r))
        using (var brush = new SolidBrush(color)) g.FillPath(brush,shape);
    }

    internal static void Text(Graphics g, string value, float size, Color color, int x, int y,
        int w, int h, bool bold=false, StringAlignment align=StringAlignment.Near, bool path=false)
    {
        if (String.IsNullOrEmpty(value) || w < 1) return;
        var family = size >= 20 ? "Segoe UI" : BodyFamily;
        if(Environment.OSVersion.Platform!=PlatformID.Win32NT) family=size>=20?"Arial":"Arial Unicode MS";
        using (var font = new Font(family, size,
            bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel))
        using (var brush = new SolidBrush(color))
        using (var format = new StringFormat {
            Alignment=align, LineAlignment=StringAlignment.Center, FormatFlags=StringFormatFlags.NoWrap,
            Trimming=path ? StringTrimming.EllipsisPath : StringTrimming.EllipsisCharacter
        }) g.DrawString(value,font,brush,new RectangleF(x,y,w,h),format);
    }

    static void Play(Graphics g, float x, float y, Color color)
    {
        using (var brush = new SolidBrush(color))
            g.FillPolygon(brush,new[]{new PointF(x,y),new PointF(x+11,y+6.5f),new PointF(x,y+13)});
    }

    static void Folder(Graphics g, float x, float y, float scale, Color color, bool solid)
    {
        var state = g.Save();
        g.TranslateTransform(x,y);
        g.ScaleTransform(scale,scale);
        using (var p = new GraphicsPath())
        using (var pen = new Pen(color,1.6f))
        using (var brush = new SolidBrush(color)) {
            p.AddLines(new Point[]{new Point(0,3),new Point(0,2),new Point(2,0),new Point(8,0),
                new Point(11,2),new Point(22,2),new Point(24,4),new Point(24,17),
                new Point(22,19),new Point(2,19),new Point(0,17)});
            p.CloseFigure();
            pen.LineJoin = LineJoin.Round;
            if (solid) { g.FillPath(brush,p); pen.Color=Paper; }
            else g.DrawPath(pen,p);
            g.DrawLine(pen,2,5,22,5);
        }
        g.Restore(state);
    }

    // Below the width needed for the longest drop hint, use a second row.
    // The header height stays fixed so the list and progress area never jump.
    internal struct HeaderLayout
    {
        internal readonly int LanguageLeft,ActionsTop,LogoTop,TextWidth;
        internal readonly Rectangle CreateBounds,OpenBounds,ToolsBounds;
        internal HeaderLayout(int width)
        {
            bool stacked=width<650;
            LanguageLeft=stacked?24:width-366;
            ActionsTop=stacked?56:30;
            LogoTop=stacked?6:25;
            TextWidth=(stacked?width-24:LanguageLeft-12)-81;
            CreateBounds=Box(width-244,ActionsTop,105,35);
            OpenBounds=Box(width-130,ActionsTop,106,35);
            ToolsBounds=Box(width-120,105,96,30);
        }
        internal Point LanguageLocation(int height)
        {
            return new Point(Px(LanguageLeft),CreateBounds.Top+(CreateBounds.Height-height)/2);
        }
    }

    internal static void Header(Graphics g, int width, Image logo)
    {
        var layout=new HeaderLayout(width);
        g.InterpolationMode=InterpolationMode.HighQualityBicubic;
        if(logo!=null) g.DrawImage(logo,new Rectangle(24,layout.LogoTop,44,44));
        Text(g,"VidBricks",22,Ink,80,layout.LogoTop-4,layout.TextWidth,30,true);
        Text(g,Language.T("拖入工程文件夹或工程清单", "Drop a folder or manifest"),13,Muted,81,layout.LogoTop+23,layout.TextWidth,22);
        using (var pen = new Pen(Line)) g.DrawLine(pen,0,95,width,95);
        Text(g,Language.T("最近使用", "Recent projects"),14,Ink,23,108,200,24,true);
    }

    internal static void Empty(Graphics g, int w, int h)
    {
        int y=h/2-28;
        if(h>=114) {
            y=h/2-6;
            Folder(g,w/2-18,y-47,1.38f,Blue,false);
            g.FillEllipse(Brushes.White,w/2+2,y-48,19,19);
            using(var brush=new SolidBrush(Blue))
            using(var pen=new Pen(Color.White,1.6f)) {
                g.FillEllipse(brush,w/2+4,y-46,15,15);
                g.DrawLine(pen,w/2+8,y-38.5f,w/2+15,y-38.5f);
                g.DrawLine(pen,w/2+11.5f,y-42,w/2+11.5f,y-35);
            }
        }
        Text(g,Language.T("开始制作第一条视频", "Create your first video"),15,Ink,0,y,w,26,true,StringAlignment.Center);
        Text(g,Language.T("点「新建工程」从空白画布开始，或打开已有的工程文件夹。", "Click New for a blank canvas or Open for a project folder."),13,Muted,0,y+32,w,24,false,StringAlignment.Center);
    }

    internal static void Card(Graphics g, int width, string name, string path, bool live)
    {
        Fill(g,Row,0,0,width,66,12);
        if (live) {
            using (var b = new SolidBrush(Color.FromArgb(29,158,79))) g.FillEllipse(b,18,21,24,24);
            Play(g,26,26.5f,Color.White);
        } else Folder(g,18,23,1,Blue,true);
        int space=width-(live ? 228 : 184);
        Text(g,name,14,Ink,56,11,space,23,true);
        Text(g,path,12,Muted,56,34,space,20,false,StringAlignment.Near,true);
    }

    internal static void Footer(Graphics g,int width,bool failed,bool busy)
    {
        using (var p = new Pen(Line)) g.DrawLine(p,0,0,width,0);
        if(busy) return;
        var c=failed ? Color.DarkOrange : Blue;
        using (var p = new Pen(c,1.3f)) g.DrawEllipse(p,25,21,12,12);
        Text(g,failed?"!":"i",10,c,23,18,16,18,true,StringAlignment.Center);
    }

    internal static void Progress(Graphics g,int width,int? percent)
    {
        if(width<6) return;
        Fill(g,Color.FromArgb(215,218,226),0,0,width,5,2.5f);
        if(percent==0) return;
        float bar=percent.HasValue ? Math.Max(5,width*percent.Value/100f) : Math.Max(5,width*0.32f);
        float x=percent.HasValue ? 0 : (width-bar)*(float)(0.5-0.5*Math.Cos(Environment.TickCount*Math.PI/900));
        Fill(g,Blue,x,0,bar,5,2.5f);
    }

    internal static void Switch(Graphics g,bool enabled)
    {
        Fill(g,enabled?Blue:Color.FromArgb(172,178,188),1,3,38,22,11);
        g.FillEllipse(Brushes.White,enabled?19:3,5,18,18);
    }

    internal static void LanguageField(Graphics g,string text,int w,int h,bool focus,bool enabled)
    {
        Fill(g,focus?Hover:Soft,1,1,w-2,h-2,(h-2)/2f);
        Text(g,text,13,enabled?Ink:Muted,13,0,w-42,h);
        using(var pen=new Pen(focus?Blue:Muted,1.5f)) {
            g.DrawLines(pen,new[]{new Point(w-23,h/2-2),new Point(w-19,h/2+2),new Point(w-15,h/2-2)});
            if(focus) using(var path=Round(1,1,w-2,h-2,(h-2)/2f)) g.DrawPath(pen,path);
        }
    }

    internal static void Button(Graphics g,string text,int w,int h,string style,bool hover,bool pressed,bool enabled)
    {
        bool primary=style=="open" || style=="primary";
        bool large=style=="open" || style=="new";
        var fg=!enabled ? Color.Gray : primary ? Color.White : Ink;
        if (style=="more") {
            if (hover || pressed) Fill(g,pressed?Line:Hover,1,1,w-2,h-2,8);
            using (var pen=new Pen(hover?Blue:Muted,1.25f))
            using (var brush=new SolidBrush(fg)) {
                g.DrawEllipse(pen,w/2-8,h/2-8,16,16);
                for(int i=-4;i<=4;i+=4) g.FillEllipse(brush,w/2+i-1,h/2-1,2,2);
            }
            return;
        }
        var fill=primary && enabled ? (pressed?Color.FromArgb(30,62,166):hover?Color.FromArgb(43,79,206):Blue)
            : (pressed?Line:hover&&enabled?Hover:style=="row"?Paper:Soft);
        Fill(g,fill,1,1,w-2,h-2,large?(h-2)/2f:7);
        if (style=="open") Folder(g,14,h/2-6,0.6f,fg,false);
        if (style=="new") using (var p=new Pen(fg,1.2f)) {
            g.DrawLine(p,14,h/2,25,h/2);
            g.DrawLine(p,19.5f,h/2-5.5f,19.5f,h/2+5.5f);
        }
        int left=large?22:0;
        Text(g,text,13,fg,left,0,w-left,h,false,StringAlignment.Center);
    }
}

internal sealed class Surface : Panel
{
    internal Surface() { DoubleBuffered=true; ResizeRedraw=true; }
}

// Keep the native drop-down list, keyboard navigation and accessibility
// object. Paint the collapsed value ourselves, including in window previews.
internal sealed class LanguagePicker : ComboBox
{
    internal LanguagePicker()
    {
        DropDownStyle=ComboBoxStyle.DropDownList;
        DrawMode=DrawMode.OwnerDrawFixed;
        ItemHeight=Theme.Px(24);
        FlatStyle=FlatStyle.Flat;
        SetStyle(ControlStyles.UserPaint|ControlStyles.OptimizedDoubleBuffer|ControlStyles.AllPaintingInWmPaint,true);
    }
    protected override void OnSelectedIndexChanged(EventArgs e) { base.OnSelectedIndexChanged(e); Invalidate(); }
    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
    protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.Clear(Theme.Paper);
        Theme.Prepare(e.Graphics);
        Theme.LanguageField(e.Graphics,GetItemText(SelectedItem),(int)Math.Round(Width/Theme.Scale),
            (int)Math.Round(Height/Theme.Scale),Focused,Enabled);
    }
    protected override void OnDrawItem(DrawItemEventArgs e)
    {
        e.DrawBackground();
        if(e.Index>=0 && e.Index<Items.Count)
            TextRenderer.DrawText(e.Graphics,GetItemText(Items[e.Index]),Font,Rectangle.Inflate(e.Bounds,-Theme.Px(6),0),
                e.ForeColor,TextFormatFlags.Left|TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine);
        e.DrawFocusRectangle();
    }
}

internal sealed class ProgressStrip : Control
{
    readonly Timer animation=new Timer { Interval=40 };
    internal int? Percent { get; private set; }
    internal ProgressStrip(string description)
    {
        AccessibleName=description;
        AccessibleRole=AccessibleRole.ProgressBar;
        TabStop=false;
        Visible=false;
        DoubleBuffered=true;
        ResizeRedraw=true;
        animation.Tick+=(s,e)=>Invalidate();
        VisibleChanged+=(s,e)=>animation.Enabled=Visible && !Percent.HasValue;
    }
    internal void ShowProgress(bool active,int? percent=null)
    {
        Percent=percent;
        Visible=active;
        animation.Enabled=Visible && !percent.HasValue;
        Invalidate();
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.Clear(Theme.Paper);
        Theme.Prepare(e.Graphics);
        Theme.Progress(e.Graphics,(int)Math.Round(Width/Theme.Scale),Percent);
    }
    protected override void Dispose(bool disposing)
    {
        if(disposing) animation.Dispose();
        base.Dispose(disposing);
    }
}

internal sealed class ActionButton : Button
{
    readonly string style;
    bool hover, pressed;
    internal ActionButton(string text, Action action, string style="")
    {
        this.style=style;
        Text=AccessibleName=text;
        FlatStyle=FlatStyle.Flat;
        FlatAppearance.BorderSize=0;
        UseVisualStyleBackColor=false;
        BackColor=Theme.Paper;
        SetStyle(ControlStyles.Opaque | ControlStyles.UserPaint,true);
        Cursor=Cursors.Hand;
        Click+=(s,e)=>action();
        DoubleBuffered=true;
    }
    protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hover=true; Invalidate(); }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover=pressed=false; Invalidate(); }
    protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); pressed=e.Button==MouseButtons.Left; Invalidate(); }
    protected override void OnMouseUp(MouseEventArgs e) { base.OnMouseUp(e); pressed=false; Invalidate(); }
    protected override void OnKeyDown(KeyEventArgs e) { base.OnKeyDown(e); if(e.KeyCode==Keys.Space) { pressed=true; Invalidate(); } }
    protected override void OnKeyUp(KeyEventArgs e) { base.OnKeyUp(e); pressed=false; Invalidate(); }
    protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); pressed=false; Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
        // ButtonBase can skip background painting. Initialize every buffered pixel,
        // including the antialiased corners and the area behind the shadow.
        e.Graphics.Clear(BackColor);
        var saved=e.Graphics.Save();
        Theme.Prepare(e.Graphics);
        Theme.Button(e.Graphics,Text,(int)Math.Round(Width/Theme.Scale),(int)Math.Round(Height/Theme.Scale),style,hover,pressed,Enabled);
        e.Graphics.Restore(saved);
        if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(e.Graphics,Rectangle.Inflate(ClientRectangle,-3,-3));
    }
}

internal sealed class UpdateSwitch : CheckBox
{
    internal UpdateSwitch()
    {
        AccessibleName=Language.T("自动检查并安装 GitHub 最新稳定版", "Automatically install stable updates from GitHub");
        Cursor=Cursors.Hand;
        AutoSize=false;
        UseVisualStyleBackColor=false;
        BackColor=Theme.Paper;
        SetStyle(ControlStyles.Opaque | ControlStyles.UserPaint,true);
        DoubleBuffered=true;
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.Clear(BackColor);
        Theme.Prepare(e.Graphics);
        int labelWidth=(int)Math.Round(Width/Theme.Scale)-40;
        Theme.Text(e.Graphics,Language.T("自动更新","Auto-update"),12,Theme.Muted,0,0,labelWidth,28);
        e.Graphics.TranslateTransform(labelWidth,0);
        Theme.Switch(e.Graphics,Checked);
        e.Graphics.ResetTransform();
        if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(e.Graphics,ClientRectangle);
    }
}
