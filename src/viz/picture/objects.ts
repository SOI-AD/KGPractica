import { art, dots, f, flat, line, many, n, oval, p, rect, smile, star, turn, wheel } from "./art";
import type { ObjectArt } from "./art";
import { ENGINEERING } from "./engineering";
import { MORE } from "./more";

const EVERYDAY: Readonly<Record<string, ObjectArt>> = {
  // ---- People ----
  person: art(
    40,
    "red",
    f("M-10 -44L-11 -4h9L0 -34L2 -4h9L10 -44z", "navy"),
    f("M-12 -4h11v4h-14q0 -4 3 -4zM1 -4h11q3 0 3 4H1z", "ink"),
    f("M-13 -70L-19 -44l6 2L-7 -62zM13 -70L19 -44l-6 2L7 -62z", "brown"),
    f("M-8 -74Q-15 -73 -17 -57l7 2V-40H10V-55l7 -2Q15 -73 8 -74L0 -69z"),
    dots("M3 -71L8 -74Q15 -73 17 -57l-7 2V-40H3z"),
    f("M-4 -80h8v7l-4 4l-4 -4z", "brown"),
    f(oval(0, -86, 9, 10), "brown"),
    f("M-10 -86Q-12 -100 1 -100Q12 -99 10 -86Q8 -92 3 -93Q-5 -91 -8 -92Q-9 -89 -10 -86z", "ink"),
    ...smile(0, -86, 0.85),
  ),
  student: art(
    46,
    "teal",
    f(rect(-19, -68, 15, 32, 5), "orange"),
    f("M-9 -40L-10 -4h9L0 -30L1 -4h9L9 -40z", "navy"),
    f("M-11 -4H0v4h-14q0 -4 3 -4zM1 -4h10q3 0 3 4H1z", "ink"),
    f("M-9 -72Q-15 -70 -16 -56l6 2V-36H10V-54l6 -2Q15 -70 9 -72L0 -67z"),
    dots("M3 -69L9 -72Q15 -70 16 -56l-6 2V-36H3z"),
    f(rect(-2, -56, 21, 15, 1.5), "yellow"),
    line("M8.5 -56v15"),
    f(oval(15, -46, 3.4), "brown"),
    f("M-13 -84Q-18 -72 -15 -62l5 -4z", "ink"),
    f("M-4 -78h8v7l-4 4l-4 -4z", "brown"),
    f(oval(0, -85, 9.5, 10), "brown"),
    f("M-11 -82Q-13 -100 1 -100Q14 -98 10 -82Q9 -90 0 -94Q-7 -92 -11 -82z", "ink"),
    ...smile(0, -84, 0.85),
  ),
  hand: art(
    78,
    "brown",
    f(rect(-16, -20, 34, 20, 2), "navy"),
    f(
      "M-14 -20Q-20 -36 -34 -50q-5 -7 2 -9q6 -1 16 12V-88q0 -7 6 -7t6 7v-6q0 -6 6 -6t6 6v7q0 -6 6 -6t6 6v8q0 -5 5 -5t5 6V-44Q18 -30 16 -20z",
    ),
    line("M-4 -88V-60M8 -87V-60M20 -80V-58"),
    dots("M22 -58h6V-44Q18 -30 16 -20H6Q20 -34 22 -58z"),
  ),
  robot: art(
    66,
    "teal",
    line("M0 -92V-84"),
    f(oval(0, -95, 4.5), "red"),
    f("M-21 -52h-7q-5 0 -5 5v17h8v-14h4zM21 -52h7q5 0 5 5v17h-8v-14h-4z", "grey"),
    f(oval(-29, -28, 5) + oval(29, -28, 5), "yellow"),
    f(rect(-14, -18, 11, 14) + rect(3, -18, 11, 14), "grey"),
    f(rect(-18, -6, 17, 6, 2) + rect(1, -6, 17, 6, 2), "ink"),
    f(rect(-21, -54, 42, 38, 5)),
    dots(rect(8, -52, 12, 34, 3)),
    f(rect(-11, -46, 22, 15, 2), "paper"),
    line("M-8 -38l4 0l3 -5l4 8l3 -3h3", "red"),
    f(rect(-24, -85, 48, 30, 8)),
    f(rect(-18, -79, 36, 18, 6), "ink"),
    flat(oval(-8, -70, 4.2) + oval(8, -70, 4.2), "yellow"),
  ),
  // ---- Living things ----
  tree: art(
    82,
    "green",
    f("M-6 -44L-9 0H9L6 -44z", "brown"),
    line("M0 -30l12 -14"),
    f(
      "M-18 -36Q-40 -36 -40 -53Q-40 -66 -29 -69Q-28 -88 -12 -90Q-2 -103 13 -96Q29 -95 30 -78Q42 -72 40 -56Q38 -38 20 -37Q10 -30 0 -36Q-10 -31 -18 -36z",
    ),
    dots("M30 -78Q42 -72 40 -56Q38 -38 20 -37Q10 -30 0 -36Q24 -44 30 -78z"),
    line("M-26 -64q6 -6 12 0M-6 -80q6 -6 12 0M4 -58q6 -6 12 0"),
  ),
  palm: art(
    78,
    "green",
    f("M-5 0Q3 -32 -2 -66l6 -1Q12 -32 8 0z", "sand"),
    line("M0 -12h8M2 -24h8M2 -36h7M1 -48h6"),
    f(
      "M1 -66Q-14 -70 -26 -46Q-39 -62 -19 -76Q-33 -80 -38 -70Q-37 -92 -13 -84Q-16 -96 -26 -97Q-4 -105 3 -82Q10 -103 29 -94Q18 -94 16 -83Q38 -90 39 -66Q31 -78 20 -74Q38 -62 26 -44Q18 -68 1 -66z",
    ),
    f(oval(-3, -63, 5) + oval(7, -62, 5), "brown"),
  ),
  plant: art(
    70,
    "green",
    line("M0 -34V-80", "green"),
    f("M0 -52Q-10 -76 -34 -74Q-30 -50 0 -52z"),
    f("M0 -58Q8 -86 34 -86Q32 -58 0 -58z"),
    f("M0 -74Q-14 -84 -6 -100Q12 -92 0 -74z"),
    line("M0 -52L-24 -67M0 -58L24 -78"),
    f("M-19 -28H19L14 0H-14z", "orange"),
    dots("M6 -28H19L14 0H4z"),
    f(rect(-23, -36, 46, 9, 2), "orange"),
  ),
  flower: art(
    56,
    "red",
    line("M0 -48V0", "green"),
    f("M0 -14Q-6 -34 -26 -30Q-22 -12 0 -14zM0 -22Q6 -40 24 -36Q20 -20 0 -22z", "green"),
    f(
      many(8, (i) => {
        const [x, y] = turn(i, 8, 17);
        return oval(x, -72 + y, 10.5);
      }),
    ),
    f(oval(0, -72, 10), "yellow"),
    dots(oval(2, -70, 7)),
  ),
  leaf: art(
    62,
    "green",
    line("M0 0V-20", "brown"),
    f("M0 -14Q-34 -30 -30 -62Q-20 -86 0 -100Q20 -86 30 -62Q34 -30 0 -14z"),
    dots("M0 -14V-100Q20 -86 30 -62Q34 -30 0 -14z"),
    line(
      "M0 -14V-88M0 -30L-20 -46M0 -30L20 -46M0 -48L-20 -64M0 -48L20 -64M0 -66L-13 -78M0 -66L13 -78",
    ),
  ),
  fish: art(
    170,
    "orange",
    f("M44 -50L84 -92Q74 -50 84 -10z"),
    f("M-20 -84Q6 -108 26 -78zM-6 -16Q6 0 22 -4L18 -24z", "yellow"),
    f("M-82 -48Q-52 -92 -8 -88Q36 -84 56 -50Q34 -14 -10 -12Q-54 -12 -82 -48z"),
    dots("M-74 -40Q-20 -26 54 -46Q34 -14 -10 -12Q-54 -12 -74 -40z"),
    line(
      "M-38 -80Q-24 -50 -40 -20M-14 -66q10 8 0 18M6 -66q10 8 0 18M-14 -44q10 8 0 18M26 -62q8 8 0 16",
    ),
    f(oval(-56, -56, 7), "white"),
    flat(oval(-57, -56, 3), "ink"),
  ),
  bird: art(
    120,
    "blue",
    line("M-4 -18V-2M8 -18V-2M-10 -1h12M2 -1h12"),
    f("M28 -48L60 -64L56 -44L34 -30z"),
    f("M-34 -72Q-32 -98 -10 -96Q8 -94 12 -72Q36 -60 38 -44Q28 -14 -2 -16Q-34 -18 -34 -72z"),
    f("M-30 -52Q-28 -20 -2 -17Q8 -20 8 -34Q-14 -34 -30 -52z", "paper"),
    f("M-6 -62Q30 -64 40 -40Q16 -28 0 -40Q-8 -48 -6 -62z", "navy"),
    line("M6 -50q12 0 22 6M8 -42q8 0 14 3"),
    f("M-33 -82L-58 -74L-33 -68z", "yellow"),
    f(oval(-18, -80, 4.5), "white"),
    flat(oval(-19, -80, 2.2), "ink"),
  ),
  // ---- On the move ----
  car: art(
    210,
    "red",
    f("M-58 -58L-36 -92Q-33 -96 -27 -96H22Q30 -96 34 -90L58 -58z"),
    f("M-44 -60L-28 -86H-6V-60zM2 -60V-86H20Q25 -86 27 -82L42 -60z", "sky"),
    f(
      "M-98 -22V-44Q-98 -58 -84 -59L-58 -62H60L86 -56Q100 -53 100 -40V-22Q100 -16 94 -16H-92Q-98 -16 -98 -22z",
    ),
    dots("M-98 -34H100V-22Q100 -16 94 -16H-92Q-98 -16 -98 -22z"),
    line("M-2 -60V-20M8 -46h10M-46 -46h10"),
    f(oval(-90, -44, 5, 7), "yellow"),
    f(rect(90, -52, 9, 12, 2), "orange"),
    ...wheel(-56, 19),
    ...wheel(58, 19),
  ),
  auto: art(
    118,
    "yellow",
    f("M-44 -56L-34 -92Q-32 -98 -24 -98H34Q48 -98 50 -84L54 -50z", "ink"),
    f("M-38 -56L-29 -84Q-28 -87 -24 -87H-8V-50zM0 -87H32Q39 -87 40 -80L43 -50H0z", "sky"),
    f("M-56 -18Q-58 -50 -38 -54H-8V-30H2V-54H52Q58 -40 57 -18z"),
    dots("M22 -54H52Q58 -40 57 -18H22z"),
    line("M-8 -87V-30M22 -46h20", "ink"),
    f(rect(2, -52, 18, 16, 3), "red"),
    f(oval(-48, -40, 6), "white"),
    ...wheel(-40, 15),
    ...wheel(38, 15),
  ),
  bus: art(
    186,
    "blue",
    f("M-90 -18V-84Q-90 -98 -76 -98H78Q90 -98 90 -86V-18z"),
    f(rect(-90, -42, 180, 10), "yellow"),
    f(
      many(5, (i) => rect(-56 + i * 28, -84, 22, 26, 3)),
      "sky",
    ),
    f("M-90 -84H-66V-50H-90z", "sky"),
    dots("M-90 -30H90V-18H-90z"),
    f(oval(-84, -26, 4), "yellow"),
    ...wheel(-52, 17),
    ...wheel(54, 17),
  ),
  truck: art(
    180,
    "orange",
    f(rect(-34, -92, 122, 72, 2)),
    dots(rect(-34, -42, 122, 22)),
    line("M-4 -92V-20M27 -92V-20M58 -92V-20"),
    f("M-88 -18V-46L-72 -72Q-70 -76 -64 -76H-40V-18z", "teal"),
    f("M-78 -48L-66 -67H-50V-48z", "sky"),
    f(rect(-90, -24, 178, 8, 2), "dark"),
    f(oval(-84, -34, 4), "yellow"),
    ...wheel(-62, 17),
    ...wheel(28, 17),
    ...wheel(66, 17),
  ),
  bicycle: art(
    160,
    "red",
    { d: oval(-48, -31, 30) + oval(48, -31, 30), ink: "ink", as: "line" },
    line(
      many(6, (i) => {
        const [x, y] = turn(i, 12, 29);
        return `M${p(-48 - x, -31 - y)}L${p(-48 + x, -31 + y)}M${p(48 - x, -31 - y)}L${p(48 + x, -31 + y)}`;
      }),
      "grey",
    ),
    f(
      "M-49.5 -31L-30 -76l4 1L-46 -30zM-29 -68L23 -68L-2 -29L-6 -29L18 -64L-30 -64zM-31 -70l3 -1L0 -31l-3 3zM20 -76l4 -1L50 -31l-4 2zM-4 -33L48 -33v4L-4 -28z",
    ),
    f(oval(-3, -31, 7), "yellow"),
    f("M8 -80Q22 -86 34 -78L22 -74z", "ink"),
    line("M-31 -72L-34 -88Q-46 -92 -48 -82M21 -72L20 -79"),
  ),
  boat: art(
    124,
    "red",
    line("M0 -26V-98"),
    f("M4 -94Q46 -66 42 -34H4z", "paper"),
    f("M-4 -84Q-34 -60 -36 -34H-4z", "yellow"),
    dots("M20 -60Q44 -56 42 -34H12z"),
    f("M-60 -28H60Q50 0 30 0H-34Q-52 0 -60 -28z"),
    f("M-60 -28H60L57 -19H-57z", "white"),
  ),
  rocket: art(
    56,
    "red",
    f("M-9 -18Q-10 -8 0 0Q10 -8 9 -18z", "yellow"),
    f("M-14 -46Q-28 -34 -27 -14L-12 -22zM14 -46Q28 -34 27 -14L12 -22z"),
    f("M0 -100Q-20 -80 -17 -48L-12 -17H12L17 -48Q20 -80 0 -100z", "paper"),
    dots("M4 -96Q20 -78 17 -48L12 -17H3Q8 -50 4 -96z"),
    f("M0 -100Q-11 -90 -15 -74H15Q11 -90 0 -100z"),
    f(oval(0, -56, 7.5), "sky"),
    line("M-14 -30H14"),
  ),
  // ---- Places ----
  house: art(
    112,
    "red",
    f(rect(22, -92, 11, 28), "brown"),
    f(rect(-42, -54, 84, 54), "paper"),
    dots(rect(20, -52, 20, 50)),
    f("M-56 -50L0 -98L56 -50z"),
    line("M-36 -59H36M-22 -71H22M-10 -82H10"),
    f(rect(-10, -34, 20, 34, 1), "teal"),
    f(rect(-34, -38, 16, 16) + rect(18, -38, 16, 16), "yellow"),
    line("M-26 -38v16M-34 -30h16M26 -38v16M18 -30h16"),
    flat(oval(5, -16, 1.6), "ink"),
  ),
  shop: art(
    124,
    "red",
    f(rect(-54, -66, 108, 66), "sand"),
    f(rect(-46, -48, 56, 32), "sky"),
    f(rect(18, -48, 26, 48), "brown"),
    f(rect(-52, -98, 104, 20, 3), "yellow"),
    line("M-34 -88H34"),
    f(many(8, (i) => (i % 2 ? "" : `M${p(-60 + i * 15, -74)}h15v16a7.5 7.5 0 0 1 -15 0z`))),
    f(
      many(8, (i) => (i % 2 ? `M${p(-60 + i * 15, -74)}h15v16a7.5 7.5 0 0 1 -15 0z` : "")),
      "paper",
    ),
    f(oval(-34, -22, 6) + oval(-22, -22, 6) + oval(-28, -31, 6), "orange"),
    f(rect(-10, -32, 14, 16), "green"),
    dots(rect(-54, -12, 72, 12)),
  ),
  factory: art(
    130,
    "orange",
    f("M36 -66L39 -100H53L56 -66z", "brown"),
    line("M39 -90H53"),
    f("M-62 0V-46L-32 -66V-46L-2 -66V-46L28 -66H60V0z"),
    dots("M34 -66H60V0H34z"),
    f(
      many(3, (i) => rect(-52 + i * 28, -34, 16, 13)),
      "sky",
    ),
    f(rect(36, -28, 15, 28), "navy"),
  ),
  // ---- Technology ----
  phone: art(
    52,
    "navy",
    f(rect(-25, -100, 50, 100, 8)),
    f(rect(-20, -88, 40, 72, 2), "sky"),
    f(rect(-14, -80, 28, 13, 3), "white"),
    f(rect(-14, -62, 20, 13, 3), "yellow"),
    f(rect(-6, -44, 20, 13, 3), "white"),
    line("M-5 -94H5", "white"),
    flat(oval(0, -8, 4), "white"),
  ),
  laptop: art(
    166,
    "grey",
    f(rect(-58, -98, 116, 80, 6), "dark"),
    f(rect(-50, -90, 100, 64, 1), "navy"),
    line("M-40 -78h28M-32 -66h40M-32 -54h26", "yellow"),
    line("M-40 -42h18", "sky"),
    f("M-66 -18H66L82 -4Q82 0 78 0H-78Q-82 0 -82 -4z"),
    f("M-16 -14H16L20 -7H-20z", "light"),
    line("M-56 -12h30M26 -12h30"),
  ),
  server: art(
    66,
    "navy",
    ...[-98, -66, -34].flatMap((y) => [
      f(rect(-32, y, 64, 28, 3)),
      line(`M-24 ${n(y + 10)}h26M-24 ${n(y + 18)}h26`, "sky"),
      flat(oval(14, y + 14, 3.2), "green"),
      flat(oval(23, y + 14, 3.2), "yellow"),
    ]),
    f(rect(-26, -6, 10, 6) + rect(16, -6, 10, 6), "ink"),
  ),
  camera: art(
    140,
    "red",
    f("M-30 -78L-20 -98H22L32 -78z", "dark"),
    f(rect(-68, -80, 136, 80, 9)),
    f(rect(-68, -56, 136, 34), "ink"),
    f(rect(-58, -90, 18, 10, 2), "yellow"),
    f(oval(0, -39, 34), "light"),
    f(oval(0, -39, 25), "navy"),
    f(oval(0, -39, 14), "teal"),
    flat(oval(-9, -48, 6), "white"),
    f(rect(42, -72, 18, 11, 2), "sky"),
    dots(rect(-66, -20, 132, 18, 6)),
  ),
  chip: art(
    100,
    "navy",
    f(
      many(5, (i) => rect(-32 + i * 14, -98, 7, 96) + rect(-48, -82 + i * 14, 96, 7)),
      "yellow",
    ),
    f(rect(-38, -88, 76, 76, 4)),
    f(rect(-22, -72, 44, 44, 2), "teal"),
    line("M-12 -60h10v10h12M-12 -40h8M12 -60v6M4 -38h8", "yellow"),
    flat(oval(-30, -80, 3), "paper"),
  ),
  bulb: art(
    72,
    "yellow",
    f(
      "M-14 -26Q-14 -36 -24 -46Q-36 -60 -28 -80Q-18 -100 0 -100Q18 -100 28 -80Q36 -60 24 -46Q14 -36 14 -26z",
    ),
    dots("M10 -98Q22 -94 28 -80Q36 -60 24 -46Q14 -36 14 -26H4Q24 -60 10 -98z"),
    line("M-6 -28L-10 -58L-4 -52L0 -60L4 -52L10 -58L6 -28", "red"),
    f(rect(-14, -27, 28, 18, 3), "grey"),
    line("M-14 -20L14 -23M-14 -13L14 -16"),
    f("M-8 -9H8L4 0H-4z", "ink"),
  ),
  battery: art(
    54,
    "green",
    f(rect(-9, -100, 18, 10, 2), "grey"),
    f(rect(-26, -92, 52, 92, 5)),
    f("M-26 -66V-87Q-26 -92 -21 -92H21Q26 -92 26 -87V-66z", "ink"),
    line("M-7 -79H7M0 -86V-72", "white"),
    f("M5 -58L-14 -28H-2L-6 -8L14 -38H2z", "yellow"),
    dots(rect(15, -64, 10, 62)),
  ),
  // ---- Things ----
  crate: art(
    106,
    "sand",
    f(rect(-50, -98, 100, 98)),
    f("M-36 -84L-22 -84L36 -14H22z", "sand"),
    line("M-50 -82H50M-50 -16H50M-34 -82V-16M34 -82V-16"),
    dots(rect(34, -82, 16, 66)),
    flat(
      many(4, (i) => oval(i % 2 ? 42 : -42, i < 2 ? -90 : -8, 2)),
      "ink",
    ),
  ),
  box: art(
    120,
    "sand",
    f("M-56 -66L0 -50V0L-56 -16z"),
    f("M56 -66L0 -50V0L56 -16z"),
    dots("M56 -66L0 -50V0L56 -16z"),
    f("M-56 -66L0 -84L56 -66L0 -50z", "brown"),
    f(
      "M-56 -66L0 -50L-14 -38L-60 -54zM56 -66L0 -50L14 -38L60 -54zM0 -84L-56 -66L-46 -82L2 -98zM0 -84L56 -66L48 -82L2 -98z",
    ),
  ),
  book: art(
    78,
    "red",
    f("M-34 -92Q-34 -99 -26 -99H36V-10H-26z"),
    f("M-34 -8Q-34 -15 -26 -15H36V-1H-26Q-34 -1 -34 -8z", "paper"),
    line("M-28 -8H36"),
    f("M-34 -92V-8Q-34 -15 -26 -15V-99Q-34 -99 -34 -92z", "ink"),
    f(rect(-14, -84, 38, 22), "yellow"),
    line("M-7 -77H17M-7 -69H9"),
    f(star(5, -38, 8, 12, 7), "yellow"),
    dots(rect(24, -97, 11, 80)),
  ),
  cup: art(
    118,
    "red",
    line("M-20 -78q-8 -10 0 -20M0 -78q-8 -10 0 -20M20 -78q-8 -10 0 -20", "grey"),
    f("M34 -58Q58 -62 56 -40Q54 -24 28 -24V-34Q44 -34 45 -42Q45 -49 34 -48z"),
    f("M-38 -66H38Q38 -12 14 -8H-14Q-38 -12 -38 -66z"),
    dots("M16 -64H38Q38 -12 14 -8H4Q18 -30 16 -64z"),
    f(oval(0, -66, 38, 7), "brown"),
    f(oval(0, -5, 48, 5), "paper"),
  ),
  coin: art(
    100,
    "yellow",
    f(oval(0, -50, 48)),
    line(oval(0, -50, 38)),
    dots("M34 -84A48 48 0 0 1 -20 -7A48 48 0 0 0 34 -84z"),
    line("M-15 -74H17M-15 -62H17M-15 -74H-4Q10 -74 10 -62Q10 -50 -4 -50H-14L10 -26"),
  ),
  ball: art(
    100,
    "red",
    f(oval(0, -50, 48)),
    f("M-46 -64Q0 -40 46 -64Q50 -50 46 -36Q0 -12 -46 -36Q-50 -50 -46 -64z", "paper"),
    dots("M34 -84A48 48 0 0 1 -20 -7A48 48 0 0 0 34 -84z"),
    flat(oval(-20, -78, 8, 5), "white"),
  ),
  clock: art(
    100,
    "teal",
    f(oval(0, -50, 48)),
    f(oval(0, -50, 37), "paper"),
    line(
      many(12, (i) => {
        const [x, y] = turn(i, 12, 33);
        return `M${p(x, -50 + y)}L${p(x * 0.85, -50 + y * 0.85)}`;
      }),
    ),
    line("M0 -50V-74M0 -50L15 -41", "ink"),
    flat(oval(0, -50, 4), "red"),
  ),
  bottle: art(
    40,
    "sky",
    f(rect(-7, -100, 14, 10, 2), "red"),
    f("M-6 -90H6V-78Q18 -70 18 -56V-6Q18 0 12 0H-12Q-18 0 -18 -6V-56Q-18 -70 -6 -78z"),
    f(rect(-18, -50, 36, 26), "paper"),
    line("M-9 -41H9M-9 -33H4"),
    dots("M6 -78Q18 -70 18 -56V-50H8zM8 -24H18V-6Q18 0 12 0H8z"),
  ),
  flask: art(
    84,
    "teal",
    f("M-11 -94V-62L-39 -10Q-42 0 -32 0H32Q42 0 39 -10L11 -62V-94z", "paper"),
    f("M-22 -42L-39 -10Q-42 0 -32 0H32Q42 0 39 -10L22 -42Q10 -48 0 -42T-22 -42z"),
    dots("M12 -45Q18 -46 22 -42L39 -10Q42 0 32 0H16Q26 -20 12 -45z"),
    f(rect(-15, -100, 30, 8, 3), "grey"),
    f(oval(-10, -20, 5) + oval(6, -28, 3.5) + oval(6, -11, 4), "white"),
  ),
  magnet: art(
    94,
    "red",
    f("M-44 -100H-18V-48Q-18 -28 0 -28T18 -48V-100H44V-46Q44 0 0 0T-44 -46z"),
    dots("M30 -76H44V-46Q44 0 0 0Q30 -14 30 -46z"),
    f("M-44 -100H-18V-78H-44zM18 -100H44V-78H18z", "light"),
  ),
  lock: art(
    76,
    "yellow",
    f("M-24 -52V-70Q-24 -100 0 -100T24 -70V-52H13V-70Q13 -88 0 -88T-13 -70V-52z", "grey"),
    f(rect(-36, -58, 72, 58, 6)),
    dots(rect(16, -56, 18, 54, 4)),
    f("M-7 -34A7.5 7.5 0 1 1 7 -34L4 -14H-4z", "ink"),
  ),
  key: art(
    44,
    "yellow",
    f("M-5 -60H5V0H-5zM5 -30H17V-22H5zM5 -14H20V-5H5z"),
    f(oval(0, -78, 21)),
    f(oval(0, -80, 9), "white"),
    dots("M15 -92A21 21 0 0 1 -8 -58A30 30 0 0 0 15 -92z"),
  ),
  letter: art(
    144,
    "paper",
    f(rect(-70, -98, 140, 98, 2)),
    line("M-70 0L-14 -52M70 0L14 -52"),
    f("M-70 -98H70L0 -40z", "sand"),
    f(star(0, -46, 12, 15, 12), "red"),
  ),
  bag: art(
    88,
    "orange",
    line("M-18 -70V-84Q-18 -98 0 -98T18 -84V-70"),
    f("M-36 -74H36L43 -4Q43 0 38 0H-38Q-43 0 -43 -4z"),
    dots("M16 -74H36L43 -4Q43 0 38 0H18z"),
    f("M-39 -40H39L41 -26H-41z", "yellow"),
    line("M-34 -33l7 -5l7 10l7 -10l7 10l7 -10l7 10l7 -10l7 10l7 -5", "red"),
  ),
  // ---- Sky and weather ----
  sun: art(
    100,
    "yellow",
    f(star(0, -50, 16, 49, 33), "red"),
    f(oval(0, -50, 31)),
    dots("M20 -74A31 31 0 0 1 -16 -23A40 40 0 0 0 20 -74z"),
    ...smile(0, -54, 1.9),
  ),
  moon: art(
    76,
    "yellow",
    f("M14 -99Q-36 -92 -36 -48T18 -1Q34 -4 38 -14Q-2 -16 -4 -52Q-4 -84 14 -99z"),
    dots("M-20 -80Q-24 -18 38 -14Q34 -4 18 -1Q-36 -4 -36 -48Q-36 -66 -20 -80z"),
  ),
  cloud: art(
    176,
    "white",
    f(
      "M-60 0Q-86 -2 -86 -26Q-84 -50 -58 -50Q-52 -86 -18 -82Q-2 -104 26 -96Q52 -90 52 -62Q84 -66 86 -34Q86 -2 56 0z",
    ),
    dots("M-60 0Q-80 -2 -85 -18Q-20 -10 80 -56Q86 -46 86 -34Q86 -2 56 0z"),
    line("M-50 -36q8 -12 20 -6M0 -66q10 -12 24 -4"),
  ),
  drop: art(
    66,
    "blue",
    f("M0 -100Q-32 -58 -32 -32Q-32 0 0 0T32 -32Q32 -58 0 -100z"),
    dots("M6 -92Q32 -56 32 -32Q32 0 0 0Q26 -26 6 -92z"),
    line("M-18 -34q0 18 14 20", "white"),
  ),
  flame: art(
    70,
    "orange",
    f(
      "M4 -100Q12 -76 24 -60Q34 -46 34 -30Q32 0 0 0T-34 -32Q-34 -50 -20 -64Q-20 -48 -10 -46Q-16 -74 4 -100z",
    ),
    f("M2 -56Q18 -36 18 -20Q16 0 0 0T-18 -20Q-18 -30 -8 -38Q-6 -30 0 -30Q-4 -44 2 -56z", "yellow"),
  ),
  mountain: art(
    170,
    "teal",
    f("M20 0L54 -70L84 0z"),
    f("M-84 0L-14 -100L56 0z"),
    dots("M-14 -100L56 0H4L-4 -40z"),
    f("M-37 -67L-14 -100L10 -66L-2 -72L-14 -60L-24 -72z", "white"),
  ),
  star: art(
    100,
    "yellow",
    f(star(0, -48, 5, 50, 21)),
    dots("M0 -48L11 -65L48 -63L19 -42L29 -8L0 -27z"),
  ),
};

/** Every ready-made object by name. The schema lists the same names. */
export const OBJECTS: Readonly<Record<string, ObjectArt>> = {
  ...EVERYDAY,
  ...ENGINEERING,
  ...MORE,
};

/** A backdrop: rays or a wall behind `ground`, and what stands far away. */
export interface SceneArt {
  sky: [string, string];
  /** Where the rays meet, as a share of the width. */
  sun: number | null;
  ground: string;
  /** Ink lines are hard to see here, so objects get a pale edge. */
  dark?: boolean;
  /** Far things, on a strip 640 wide that stands on y = 0. */
  far: { d: string; ink: string }[];
  /** Lines on the ground, in a strip that starts at y = 0. */
  near: { d: string; ink: string }[];
}

const windows = (x: number, y: number, across: number, down: number) =>
  many(across * down, (i) => rect(x + (i % across) * 14, y + Math.floor(i / across) * 16, 7, 9));

export const SCENES: Readonly<Record<string, SceneArt>> = {
  field: {
    sky: ["#d5ebfb", "#e9f5fd"],
    sun: 0.8,
    ground: "#8cc474",
    far: [
      { d: "M0 0V-34Q80 -74 170 -34T360 -40T540 -32T640 -46V0z", ink: "#b9dba5" },
      { d: "M0 0V-14Q120 -40 260 -14T520 -14T640 -20V0z", ink: "#a3cf8d" },
    ],
    near: [
      {
        d: many(16, (i) => `M${p(14 + i * 41, 16 + (i % 3) * 11)}l3 -7l3 7l3 -7l3 7`),
        ink: "#5c9c48",
      },
    ],
  },
  street: {
    sky: ["#fde3cf", "#fdeee1"],
    sun: 0.2,
    ground: "#a9a7b5",
    far: [
      {
        d:
          rect(20, -96, 74, 96) +
          rect(188, -124, 62, 124) +
          rect(386, -104, 82, 104) +
          rect(560, -130, 64, 130),
        ink: "#f0c4b0",
      },
      {
        d: rect(100, -66, 82, 66) + rect(256, -80, 122, 80) + rect(474, -72, 80, 72),
        ink: "#e8b39d",
      },
      {
        d:
          windows(32, -84, 4, 4) +
          windows(198, -112, 3, 5) +
          windows(398, -92, 4, 4) +
          windows(570, -118, 3, 5),
        ink: "#fdeee1",
      },
    ],
    near: [{ d: many(9, (i) => rect(10 + i * 74, 22, 40, 4)), ink: "#f6f5fa" }],
  },
  room: {
    sky: ["#fbeccb", "#f8e4b9"],
    sun: null,
    ground: "#c99a63",
    far: [{ d: rect(0, -8, 640, 8), ink: "#8a5a2b" }],
    near: [
      {
        d: "M0 18H640M0 38H640M90 0V18M280 0V18M470 0V18M180 18V38M380 18V38M560 18V38",
        ink: "#a87b48",
      },
    ],
  },
  lab: {
    sky: ["#d9efec", "#e6f5f3"],
    sun: null,
    ground: "#7f9bb0",
    far: [
      { d: rect(0, -6, 640, 6), ink: "#4a6b83" },
      {
        d:
          many(33, (i) => rect(i * 20 - 0.5, -64, 1, 58)) +
          rect(0, -64, 640, 1) +
          rect(0, -35, 640, 1),
        ink: "#b5dad5",
      },
    ],
    near: [],
  },
  sea: {
    sky: ["#fdeab0", "#fdf4d6"],
    sun: 0.5,
    ground: "#4f9fd0",
    far: [{ d: "M420 0Q470 -40 520 -20T600 0z", ink: "#9fc9a0" }],
    near: [
      {
        d: many(18, (i) => `M${p((i * 97) % 620, 10 + (i % 5) * 13)}q8 -6 16 0t16 0`),
        ink: "#d5ebfb",
      },
    ],
  },
  night: {
    sky: ["#231d57", "#2b2468"],
    sun: 0.82,
    ground: "#1b3f4a",
    dark: true,
    far: [
      {
        d: many(26, (i) => oval((i * 137) % 640, -60 - ((i * 71) % 190), i % 4 ? 1.2 : 2.2)),
        ink: "#fbeccb",
      },
      { d: "M0 0V-30Q90 -64 190 -28T400 -36T640 -24V0z", ink: "#1a1647" },
    ],
    near: [
      {
        d: many(16, (i) => `M${p(14 + i * 41, 16 + (i % 3) * 11)}l3 -7l3 7l3 -7l3 7`),
        ink: "#2f6a6c",
      },
    ],
  },
  workshop: {
    sky: ["#e3e1ec", "#ebe9f2"],
    sun: null,
    ground: "#b9a98f",
    far: [
      { d: many(4, (i) => rect(40 + i * 150, -170, 110, 62)), ink: "#cfe3f1" },
      {
        d: many(4, (i) => rect(93 + i * 150, -170, 4, 62) + rect(40 + i * 150, -141, 110, 4)),
        ink: "#e3e1ec",
      },
      { d: rect(0, -58, 640, 6) + rect(0, -10, 640, 10), ink: "#c5c1d6" },
    ],
    near: [
      { d: many(22, (i) => `M${p(i * 32 + 16, 6)}l-14 10`), ink: "#f2a900" },
      { d: "M0 34H640", ink: "#a08f73" },
    ],
  },
  data_centre: {
    sky: ["#1f3a5c", "#234166"],
    sun: null,
    ground: "#3a5578",
    dark: true,
    far: [
      { d: many(8, (i) => rect(12 + i * 80, -170, 56, 170)), ink: "#182d49" },
      {
        d: many(64, (i) => rect(18 + (i % 8) * 80, -162 + Math.floor(i / 8) * 20, 30, 3)),
        ink: "#3f6c9b",
      },
      {
        d: many(64, (i) => oval(58 + (i % 8) * 80, -160 + Math.floor(i / 8) * 20, 2)),
        ink: "#4fc08d",
      },
    ],
    near: [{ d: "M0 20H640M80 0L40 50M240 0L220 50M400 0L420 50M560 0L600 50", ink: "#4c6b92" }],
  },
  space: {
    sky: ["#17123f", "#1c164a"],
    sun: 0.3,
    ground: "#4c86c6",
    dark: true,
    far: [
      {
        d: many(40, (i) => oval((i * 137) % 640, -30 - ((i * 71) % 230), i % 5 ? 1.1 : 2.2)),
        ink: "#fbeccb",
      },
    ],
    near: [{ d: "M60 14q40 -8 90 4M250 22q60 -10 110 2M470 12q50 -6 100 6", ink: "#8fc79a" }],
  },
};
