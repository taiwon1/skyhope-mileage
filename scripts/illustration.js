export function setupIllustrations() {
  const pen = document.getElementById("chapel").getContext("2d");
  const ink = "#16182a";
  const blue = "#354fff";
  const gold = "#ffbf31";
  pen.scale(3, 3);
  pen.lineCap = pen.lineJoin = "round";
  function draw(path, fill, stroke = ink, width = 1.65) {
    const shape = new Path2D(path);
    if (fill) {
      pen.fillStyle = fill;
      pen.fill(shape);
    }
    if (stroke) {
      pen.strokeStyle = stroke;
      pen.lineWidth = width;
      pen.stroke(shape);
    }
  }
  draw("M43 164 Q123 158 274 163 Q269 170 156 169 Q37 170 43 164", "#e4e8ff", null);
  draw("M37 163 Q133 161 230 163 M244 163 l38 0 M27 163 h4");
  draw("M46 75 Q40 66 52 65 C51 52 70 50 73 62 Q84 59 86 73 L46 75 M231 40 Q230 32 240 32 C242 18 260 22 259 34 Q270 33 270 41 Z", "white", ink, 1.2);
  draw("M84 152 L83 105 135 57 195 103 194 162 85 162 Z", "white");
  draw("M186 103 L235 102 237 161 185 162 Z", "#e0e5ff");
  draw("M136 56 Q169 52 199 57 L248 109 186 108 Z", blue);
  draw("M73 108 L135 49 197 108 189 114 135 63 80 114 Z", "white");
  draw("M132 52 L132 35 122 35 122 29 132 29 132 18 139 18 139 29 149 29 149 35 139 35 139 53", gold);
  draw("M117 162 L117 139 C117 114 154 114 154 139 L154 162 Z", blue);
  draw("M135 125 L136 161 M130 146 v4 M141 146 v4 M109 162 L109 157 161 157 161 162", "white");
  draw("M125 98 A11 11 0 1 1 147 98 A11 11 0 1 1 125 98", "#ffda70");
  draw("M136 88 v20 M126 98 h20 M204 61 l38 40 M149 60 l43 43 M174 66 l24 26", null, ink, 1.2);
  for (const offset of [196,216]) {
    pen.save();
    pen.translate(offset,121);
    draw("M0 20 V6 C0 -2 10 -2 10 6 V20 Z", "white");
    draw("M5 2 V19 M1 9 H9", null, ink, 1);
    pen.restore();
  }
  draw("M56 161 C42 159 46 139 58 140 C53 123 74 121 77 136 C89 116 103 132 96 145 C109 146 107 160 99 162 Z", blue);
  draw("M62 147 l6 6 M69 139 l4 20 M91 140 l-7 12", null, "white", 1.4);
  pen.save();
  pen.translate(247,142);
  pen.rotate(.22);
  draw("M-22 0 A23 23 0 1 0 24 0 A23 23 0 1 0 -22 0", gold);
  draw("M-18 0 A18 18 0 1 0 18 0 A18 18 0 1 0 -18 0", "#ffdf83");
  draw("M-5 10 V-10 H2 C13 -10 12 3 2 3 H-5", null, ink, 3);
  pen.restore();
  for (const [left,top,size] of [[48,110,1],[95,31,.7],[267,83,.9],[288,113,.5]]) {
    pen.save();
    pen.translate(left,top);
    pen.scale(size,size);
    draw("M0 -10 Q1 0 8 0 Q0 1 0 10 Q-1 0 -8 0 Q0 -1 0 -10", blue, blue, 1);
    pen.restore();
  }
  draw("M108 44 l-6 -3 M111 36 l-4 -6 M230 66 l3 -8 M238 71 l8 -5 M39 120 l-4 4", null, gold, 2.4);

  const icons = {
    scan: "M3 3H9V9H3ZM15 3H21V9H15ZM3 15H9V21H3ZM15 15H18V18H15ZM21 14V16M21 20V21H19M14 20V21",
    plus: "M12 4V20M4 12H20",
    lock: "M6 10V8A6 6 0 0 1 18 8V10M5 10H19Q21 10 21 12V19Q21 21 19 21H5Q3 21 3 19V12Q3 10 5 10M12 14V17",
    settings: "M3 6H6M10 6H21M3 12H14M18 12H21M3 18H6M10 18H21M6 6A2 2 0 1 0 10 6A2 2 0 1 0 6 6M14 12A2 2 0 1 0 18 12A2 2 0 1 0 14 12M6 18A2 2 0 1 0 10 18A2 2 0 1 0 6 18",
    archive: "M3 4H21V9H3ZM5 9V20H19V9M10 13H14",
    home: "M3 10L12 2L21 10V20Q21 21 20 21H15V14H9V21H4Q3 21 3 20Z",
    accounts: "M12 8A4 4 0 1 1 4 8A4 4 0 1 1 12 8 M1 20Q1 14 8 14Q11 14 12 15 M14 11L17 14L23 7",
    newcomer: "M12 21V12 Q12 3 22 3 Q22 13 12 13 M12 17 Q2 17 2 7 Q12 7 12 17",
    record: "M20 13V19Q20 21 18 21H5Q3 21 3 19V6Q3 4 5 4H12 M9 15L10 11L19 2L22 5L13 14Z M17 4L20 7",
    summary: "M4 20V12H8V20Z M10 20V4H14V20Z M16 20V8H20V20Z",
    attend: "M7 5H5Q3 5 3 7V19Q3 21 5 21H19Q21 21 21 19V7Q21 5 19 5H17 M8 3V7 M16 3V7 M8 5H16 M8 14L11 17L16 11",
    ranking: "M6 3H18V8Q18 15 12 15Q6 15 6 8Z M6 5H2Q2 12 7 12 M18 5H22Q22 12 17 12 M12 15V20 M7 21H17",
    students: "M12 8A4 4 0 1 1 4 8A4 4 0 1 1 12 8 M1 20Q1 14 8 14Q15 14 15 20 M16 4Q22 8 16 12 M18 14Q23 15 23 20",
    notice: "M3 9H8L20 4V19L8 14H3Z M8 9V14 M5 14L7 21H11L9 15",
    early: "M12 7A5 5 0 1 1 12 17A5 5 0 1 1 12 7 M12 1V4 M12 20V23 M1 12H4 M20 12H23 M4 4L6 6 M18 18L20 20 M4 20L6 18 M18 6L20 4",
    points: "M12 2A10 10 0 1 1 12 22A10 10 0 1 1 12 2 M9 17V7H13Q19 10 13 13H9"
  };
  function lineIcon(name, color) {
    const icon = document.createElement("canvas");
    icon.width = icon.height = 72;
    icon.setAttribute("aria-hidden", "true");
    const brush = icon.getContext("2d");
    brush.scale(3, 3);
    brush.lineJoin = brush.lineCap = "round";
    brush.strokeStyle = color;
    brush.lineWidth = 1.7;
    brush.stroke(new Path2D(icons[name]));
    return icon;
  }
  const menuIcons={"qr-mine":"scan","qr-open":"scan","quick-attend":"plus","year-open":"archive","settings-open":"settings","my-notices":"notice","my-class":"students","public-summary":"summary","public-ranking":"ranking","compose-shortcut":"record"};
  document.querySelectorAll("[data-tab], #quick-accounts, .change-password,"+Object.keys(menuIcons).map(id=>"#"+id).join(",")).forEach(button => {
    const icon = lineIcon(button.dataset.tab || menuIcons[button.id] || (button.classList.contains("change-password")?"lock":"accounts"), "#ffffff");
    const url = 'url("' + icon.toDataURL() + '")';
    button.style.setProperty("--icon", url);
  });
  return record => {
    const type = record.earlybird ? "early" : record.activity === "주일예배 출석" ? "attend" : "points";
    const icon = lineIcon(type, { early: "#c67800", attend: blue, points: "#168161" }[type]);
    icon.className = type;
    return icon;
  };
}
