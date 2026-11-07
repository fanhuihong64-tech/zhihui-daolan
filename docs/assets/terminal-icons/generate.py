# 知径终端点位图标：24 单位网格，物件 2 单位线宽圆端圆角，人形实心。生成 SVG + Android VectorDrawable
import json, os, sys
S='s'; F='f'
def C(cx,cy,r): return f"M{cx-r},{cy} a{r},{r} 0 1,0 {2*r},0 a{r},{r} 0 1,0 {-2*r},0"
ICONS = [
 ("scenic","景点",[(S,"M2.5 19.5 L9 8.5 L13 15 L15.5 11.5 L21.5 19.5 Z"),(S,C(17,5.5,2))]),
 ("exhibition","展馆",[(S,"M3 9 L12 4 L21 9 Z"),(S,"M6 12 V17.5 M10 12 V17.5 M14 12 V17.5 M18 12 V17.5"),(S,"M3 20.5 H21")]),
 ("memorial","纪念馆",[(S,"M12 2.5 L14.5 5.5 V16.5 H9.5 V5.5 Z"),(S,"M6.5 16.5 H17.5 V20.5 H6.5 Z"),(S,"M4 20.5 H20")]),
 ("visitor_center","游客中心",[(S,"M3.5 10.5 L12 3.5 L20.5 10.5 V20.5 H3.5 Z"),(F,C(12,11,1.4)),(S,"M12 14.5 V17.5")]),
 ("ticket","售票",[(S,"M3 6.5 H21 V10 A2 2 0 0 0 21 14 V17.5 H3 V14 A2 2 0 0 0 3 10 Z"),(S,"M15 8.5 V9.5 M15 11.5 V12.5 M15 14.5 V15.5")]),
 ("toilet","厕所",[(F,C(6.5,4.5,2)),(F,"M4 8 H9 V15 H8 V21 H5 V15 H4 Z"),(S,"M12 3 V21"),(F,C(17.5,4.5,2)),(F,"M16 8 H19 L21.5 15 H19.5 V21 H15.5 V15 H13.5 Z")]),
 ("toilet_accessible","无障碍厕所",[(F,C(7,4,1.8)),(S,"M7 8 V13 H11.5 L13 17"),(S,"M4.2 11.2 A4.6 4.6 0 1 0 11.4 17.6"),(S,"M15 3 V21"),(F,C(19.5,5,1.8)),(F,"M17.5 8.5 H21.5 V14.5 H20.5 V21 H18.5 V14.5 H17.5 Z")]),
 ("nursery","母婴",[(S,"M8.5 9 H15.5 V19 A2.5 2.5 0 0 1 13 21.5 H11 A2.5 2.5 0 0 1 8.5 19 Z"),(S,"M10 9 V6.5 A2 2 0 0 1 14 6.5 V9"),(S,"M8.5 13 H11 M8.5 16.5 H11"),(S,"M12 2.5 V4.5")]),
 ("parking","停车",[(S,"M6 3 H18 A3 3 0 0 1 21 6 V18 A3 3 0 0 1 18 21 H6 A3 3 0 0 1 3 18 V6 A3 3 0 0 1 6 3 Z"),(S,"M9.5 17 V7 H13 A3 3 0 0 1 13 13 H9.5")]),
 ("bus","公交",[(S,"M8 3 H16 A3 3 0 0 1 19 6 V18 H5 V6 A3 3 0 0 1 8 3 Z"),(S,"M5 11 H19"),(S,"M8 18 V21 M16 18 V21"),(F,C(8.5,14.5,1.2)),(F,C(15.5,14.5,1.2))]),
 ("entrance","出入口",[(S,"M13 3.5 H20.5 V20.5 H13"),(S,"M3 12 H12.5 M9 8.5 L12.5 12 L9 15.5")]),
 ("food","餐饮",[(S,"M3 12.5 H21 C21 17.5 17 20.5 12 20.5 C7 20.5 3 17.5 3 12.5 Z"),(S,"M14.5 3.5 L10.5 10 M19.5 4.5 L13.5 10")]),
 ("shop","购物",[(S,"M4.5 8 H19.5 L18.5 21 H5.5 Z"),(S,"M9 11 V6.5 A3 3 0 0 1 15 6.5 V11")]),
 ("medical","医务",[(S,"M9 3 H15 V9 H21 V15 H15 V21 H9 V15 H3 V9 H9 Z")]),
 ("rest","休息",[(S,"M4 7.5 H20 M3 12.5 H21"),(S,"M6 7.5 V19.5 M18 7.5 V19.5")]),
 ("viewpoint","观景台",[(S,C(6.5,15.5,4)),(S,C(17.5,15.5,4)),(S,"M10.5 14.5 H13.5"),(S,"M3.5 13 L6 5.5 H9.5 L10.5 12 M20.5 13 L18 5.5 H14.5 L13.5 12")]),
 ("photo","拍照点",[(S,"M3 8 H7 L9 5 H15 L17 8 H21 V19.5 H3 Z"),(S,C(12,13.2,3.5))]),
 ("charging","充电",[(S,"M5 7 H17 A2 2 0 0 1 19 9 V15 A2 2 0 0 1 17 17 H5 A2 2 0 0 1 3 15 V9 A2 2 0 0 1 5 7 Z"),(S,"M21.5 10.5 V13.5"),(F,"M12 8.5 L7.5 12.8 H10.5 L9.5 15.5 L14 11.2 H11 Z")]),
 ("water","饮水",[(S,"M6 10 H18 L16.5 21 H7.5 Z"),(S,"M6.6 14.5 H17.4"),(F,"M12 2 C12 2 9.5 4.8 9.5 6.2 A2.5 2.5 0 0 0 14.5 6.2 C14.5 4.8 12 2 12 2 Z")]),
 ("info","问询",[(S,C(12,12,9)),(S,"M9.5 9.5 A2.5 2.5 0 1 1 13.2 11.7 C12.4 12.2 12 12.8 12 13.6 V14"),(F,C(12,17.2,1.3))]),
 ("accessible","无障碍通道",[(F,C(11,3.8,2)),(S,"M11 8 V14 H17 L19 19.5"),(S,"M7.5 11 A5.5 5.5 0 1 0 15.6 19.2")]),
]
def svg(els,color="currentColor",size=24):
    out=[]
    for k,d in els:
        if k==S: out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>')
        else: out.append(f'<path d="{d}" fill="{color}"/>')
    return "".join(out)
def vd(name,label,els):
    p=[]
    for k,d in els:
        if k==S: p.append(f'    <path\n        android:pathData="{d}"\n        android:strokeColor="#FF000000"\n        android:strokeWidth="2"\n        android:strokeLineCap="round"\n        android:strokeLineJoin="round" />')
        else: p.append(f'    <path\n        android:pathData="{d}"\n        android:fillColor="#FF000000" />')
    return f'''<?xml version="1.0" encoding="utf-8"?>
<!-- 知径终端点位图标「{label}」：24 网格，线宽 2。源 docs/assets/terminal-icons/ic_poi_{name}.svg，用时按语义色着色（app:tint / setTint） -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
'''+"\n".join(p)+"\n</vector>\n"
if __name__=="__main__":
    wt=sys.argv[1] if len(sys.argv)>1 else os.path.join(os.path.dirname(os.path.abspath(__file__)),"../../..")
    sd=f"{wt}/docs/assets/terminal-icons"; dd=f"{wt}/android/app/src/main/res/drawable"
    os.makedirs(sd,exist_ok=True); os.makedirs(dd,exist_ok=True)
    for n,l,e in ICONS:
        open(f"{sd}/ic_poi_{n}.svg","w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" role="img" aria-label="{l}"><title>{l}</title>{svg(e,"#1F2A37")}</svg>\n')
        open(f"{dd}/ic_poi_{n}.xml","w").write(vd(n,l,e))
    pass
    print(len(ICONS))
