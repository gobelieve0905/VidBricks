using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

// All dimensions are logical pixels at 96 DPI. Only the project list scrolls.
internal static class Theme
{
    internal static readonly Color Paper = Color.FromArgb(242, 241, 240);
    internal static readonly Color Ink = Color.FromArgb(38, 38, 38);
    internal static readonly Color Muted = Color.FromArgb(108, 108, 108);
    internal static readonly Color Blue = Color.FromArgb(55, 95, 226);
    internal static readonly Color Line = Color.FromArgb(214, 213, 212);
    internal static float Scale = 1;
    internal static int Px(int value) { return (int)Math.Round(value * Scale); }
    internal static Rectangle Box(int x, int y, int w, int h)
    {
        return new Rectangle(Px(x), Px(y), Px(w), Px(h));
    }

    internal static void Prepare(Graphics g)
    {
        g.ScaleTransform(Scale, Scale);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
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
        var family = size >= 20 ? "Segoe UI" : "Microsoft YaHei UI";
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

    internal static void Header(Graphics g, int width)
    {
        Fill(g,Blue,28,30,31,24,5);
        Fill(g,Paper,34,35,35,28,7);
        Fill(g,Blue,36,37,31,24,5);
        Play(g,47,42,Paper);
        Text(g,"Remotion Studio Agent",23,Ink,82,21,width-404,31,true);
        Text(g,"拖入工程文件夹或工程清单",13,Muted,83,51,width-405,21);
        using (var pen = new Pen(Line)) g.DrawLine(pen,0,95,width,95);
        Text(g,"最近使用",14,Ink,23,108,128,24,true);
        Text(g,"工程保存在原位置",11,Muted,width-195,108,172,24,false,StringAlignment.Far);
    }

    internal static void Empty(Graphics g, int w, int h)
    {
        int y=h/2-10;
        Folder(g,w/2-17,y-40,1.4f,Blue,false);
        using(var pen=new Pen(Blue,1.8f)) {
            g.DrawLine(pen,w/2-5,y-23,w/2+5,y-23);
            g.DrawLine(pen,w/2,y-28,w/2,y-18);
        }
        Text(g,"打开第一个 Remotion 工程",15,Ink,0,y,w,26,true,StringAlignment.Center);
        Text(g,"选择包含 package.json 的工程文件夹，或新建一个分层样板。",13,Muted,0,y+30,w,24,false,StringAlignment.Center);
    }

    internal static void Card(Graphics g, int width, string name, string path, bool live)
    {
        Fill(g,Color.FromArgb(232,231,230),0,0,width,66,12);
        if (live) {
            using (var b = new SolidBrush(Color.FromArgb(29,158,79))) g.FillEllipse(b,18,21,24,24);
            Play(g,26,26.5f,Color.White);
        } else Folder(g,18,23,1,Blue,true);
        int space=width-(live ? 219 : 178);
        Text(g,name,14,Ink,56,11,space,23,true);
        Text(g,path,11.5f,Muted,56,34,space,20,false,StringAlignment.Near,true);
    }

    internal static void Footer(Graphics g, int width, string status, bool failed, bool busy, string update, bool install)
    {
        using (var p = new Pen(Line)) g.DrawLine(p,0,0,width,0);
        var c=failed ? Color.DarkOrange : Blue;
        using (var p = new Pen(c,1.3f)) {
            if (busy) g.DrawArc(p,25,21,13,13,(Environment.TickCount/3)%360,285);
            else g.DrawEllipse(p,25,21,12,12);
        }
        if (!busy) Text(g,failed?"!":"i",10,c,23,18,16,18,true,StringAlignment.Center);
        int right=width-157-(busy?60:0)-(install?116:0);
        int updateWidth=String.IsNullOrEmpty(update)?0:Math.Min(180, right-254);
        Text(g,status,12.5f,Ink,47,10,right-54-updateWidth,35);
        Text(g,update,11,Muted,right-updateWidth,10,updateWidth,35,false,StringAlignment.Far);
    }

    internal static void Switch(Graphics g,bool enabled)
    {
        using (var pen=new Pen(enabled?Color.FromArgb(0,119,246):Color.DarkGray,21)) {
            pen.StartCap=pen.EndCap=LineCap.Round;
            g.DrawLine(pen,12,14,28,14);
        }
        g.FillEllipse(Brushes.White,enabled?19:3,5,18,18);
    }

    internal static void Button(Graphics g,string text,int w,int h,string style,bool hover,bool pressed,bool enabled)
    {
        bool primary=style=="open" || style=="primary";
        var fg=!enabled ? Color.Gray : primary ? Color.White : Ink;
        if (style=="more") {
            if (hover) Fill(g,Line,1,1,w-2,h-2,6);
            using (var pen=new Pen(fg,1.25f))
            using (var brush=new SolidBrush(fg)) {
                g.DrawEllipse(pen,4,h/2-6,12,12);
                for (int i=6;i<=12;i+=3) g.FillEllipse(brush,i,h/2-1,1.7f,1.7f);
                g.DrawLines(pen,new[]{new Point(21,h/2-1),new Point(24,h/2+2),new Point(27,h/2-1)});
            }
            return;
        }
        using (var outline=Round(1,1,w-2,h-3,6))
        using (var p=new Pen(hover?Blue:Color.FromArgb(205,205,205),0.8f)) {
            Fill(g,Color.FromArgb(28,0,0,0),1,2,w-2,h-2,6);
            if (primary && enabled) {
                using (var b=new LinearGradientBrush(new Rectangle(0,0,w,h),hover?Blue:Color.FromArgb(62,80,212),
                    pressed?Color.DarkBlue:Color.FromArgb(20,46,190),90f)) g.FillPath(b,outline);
            } else {
                g.FillPath(pressed ? Brushes.Gainsboro : hover ? Brushes.AliceBlue : Brushes.White,outline);
                g.DrawPath(p,outline);
            }
        }
        if (style=="open") Folder(g,11,h/2-6,0.58f,fg,false);
        if (style=="new") using (var p=new Pen(fg,1.2f)) {
            g.DrawLine(p,11,h/2-1,21,h/2-1);
            g.DrawLine(p,16,h/2-6,16,h/2+4);
        }
        int left=style=="open"?24:style=="new"?21:0;
        Text(g,text,13,fg,left,0,w-left,h-2,false,StringAlignment.Center);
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
        BackColor=Color.Transparent;
        Cursor=Cursors.Hand;
        Click+=(s,e)=>action();
        DoubleBuffered=true;
    }
    protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hover=true; Invalidate(); }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover=pressed=false; Invalidate(); }
    protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); pressed=true; Invalidate(); }
    protected override void OnMouseUp(MouseEventArgs e) { base.OnMouseUp(e); pressed=false; Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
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
        AccessibleName="自动检查并安装 GitHub 最新稳定版";
        Cursor=Cursors.Hand;
        AutoSize=false;
        DoubleBuffered=true;
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        Theme.Prepare(e.Graphics);
        Theme.Switch(e.Graphics,Checked);
        e.Graphics.ResetTransform();
        if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(e.Graphics,ClientRectangle);
    }
}
