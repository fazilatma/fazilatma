import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getOptiBidData, type JsonStoreProduct } from "@/lib/json-store";
import { isLaptopCatalogProduct } from "@/lib/store-catalog-sections";
import { absoluteUrl, breadcrumbJsonLd, buildSeoMetadata, jsonLd } from "@/lib/seo";

export const revalidate = 300;

type Topic = {
  slug: string;
  h1: string;
  title: string;
  description: string;
  intro: string[];
  match: (product: JsonStoreProduct) => boolean;
  faq: Array<{ q: string; a: string }>;
};

const usage = (product: JsonStoreProduct) => String(product.specs?.["کاربری"] || "");
const text = (product: JsonStoreProduct) => `${product.title} ${product.category}`;

const topics: Topic[] = [
  {
    slug: "thinkpad",
    h1: "لپ‌تاپ لنوو تینک‌پد؛ خرید با قیمت و مشخصات",
    title: "قیمت و خرید لپ‌تاپ لنوو تینک‌پد | OptiBid",
    description:
      "خرید لپ‌تاپ لنوو تینک‌پد نو و استوک با مشخصات کامل، قیمت شفاف و مهلت تست. مقایسه مدل‌های T و X و انتخاب مدل مناسب کار اداری.",
    intro: [
      "سری تینک‌پد لنوو برای کار اداری و برنامه‌نویسی ساخته شده است. بدنهٔ مقاوم و کیبورد خوب، این سری را محبوب شرکت‌ها کرده است.",
      "در این صفحه مدل‌های موجود را با قیمت و مشخصات می‌بینید. هر کالا مهلت تست دارد و وضعیت نو یا استوک آن مشخص است.",
    ],
    match: (product) => /thinkpad|تینک\s*پد/i.test(text(product)),
    faq: [
      {
        q: "تفاوت تینک‌پد نو و استوک چیست؟",
        a: "مدل نو آکبند و با گارانتی شرکتی است. مدل استوک کارکرده و بازرسی‌شده است و قیمت پایین‌تری دارد.",
      },
      {
        q: "برای کار اداری کدام سری مناسب‌تر است؟",
        a: "سری T برای کار روزمرهٔ اداری کافی است. سری X سبک‌تر و گران‌تر است.",
      },
      {
        q: "مهلت تست چطور محاسبه می‌شود؟",
        a: "مهلت تست در صفحهٔ هر محصول و شرایط سفارش نوشته شده است.",
      },
    ],
  },
  {
    slug: "gaming",
    h1: "لپ‌تاپ گیمینگ و گرافیک مجزا با قیمت روز",
    title: "قیمت و خرید لپ‌تاپ گیمینگ RTX | OptiBid",
    description:
      "خرید لپ‌تاپ گیمینگ با کارت گرافیک RTX برای بازی، تدوین و رندر؛ مقایسه مشخصات، قیمت شفاف و ارسال سریع از OptiBid.",
    intro: [
      "لپ‌تاپ گیمینگ به کارت گرافیک مجزا و خنک‌کاری قوی نیاز دارد. مدل‌های RTX برای بازی و رندر گزینهٔ مطمئن‌تری هستند.",
      "در این صفحه فقط مدل‌های گیمینگ را می‌بینید. مشخصات پردازنده و حافظه کنار قیمت آمده است.",
    ],
    match: (product) =>
      /گیمینگ|بازی|rtx|gtx|legion|nitro|rog|tuf|omen|predator|لژیون/i.test(`${text(product)} ${usage(product)}`),
    faq: [
      { q: "برای بازی کدام کارت گرافیک کافی است؟", a: "کارت RTX 4050 برای بازی روزمره کافی است. برای تدوین سنگین، RTX 4060 به بالا را انتخاب کنید." },
      { q: "خنک‌کاری لپ‌تاپ گیمینگ مهم است؟", a: "بله. بدنهٔ ضخیم‌تر و فن قوی‌تر از افت کارایی در بازی‌های طولانی جلوگیری می‌کند." },
      { q: "گارانتی این مدل‌ها چند ماه است؟", a: "مدت گارانتی در صفحهٔ هر محصول مشخص شده است." },
    ],
  },
  {
    slug: "student",
    h1: "لپ‌تاپ دانشجویی؛ سبک و اقتصادی",
    title: "قیمت و خرید لپ‌تاپ دانشجویی و اقتصادی | OptiBid",
    description:
      "بهترین لپ‌تاپ‌های دانشجویی و اقتصادی با قیمت مناسب، وزن کم و باتری خوب؛ مقایسه و خرید آنلاین از فروشگاه OptiBid.",
    intro: [
      "برای کلاس و کارهای دانشگاهی، وزن کم و باتری خوب مهم‌تر از پردازندهٔ قوی است. مدل‌های اقتصادی این نیاز را پوشش می‌دهند.",
      "در این صفحه مدل‌های سبک را با قیمت می‌بینید. فیلتر بودجه در صفحهٔ فروشگاه هم به انتخاب کمک می‌کند.",
    ],
    match: (product) =>
      /دانشجوی|اقتصادی|ideapad|aspire|vivobook|pavilion|inspiron/i.test(`${text(product)} ${usage(product)}`) ||
      Number(product.price || 0) < 35_000_000,
    faq: [
      { q: "برای دانشجو چند گیگ رم کافی است؟", a: "برای نرم‌افزارهای درسی، ۸ گیگ کافی است. اگر برنامه‌نویسی می‌کنید، ۱۶ گیگ را انتخاب کنید." },
      { q: "لپ‌تاپ استوک برای دانشجو مناسب است؟", a: "بله. مدل استوک سالم با قیمت کمتر گزینهٔ خوبی است." },
      { q: "ارسال به شهرستان انجام می‌شود؟", a: "بله. ارسال به سراسر ایران انجام می‌شود و شرایطش در صفحهٔ محصول آمده است." },
    ],
  },
  {
    slug: "office",
    h1: "لپ‌تاپ اداری و شرکتی با گارانتی",
    title: "قیمت و خرید لپ‌تاپ اداری و شرکتی | OptiBid",
    description:
      "خرید لپ‌تاپ اداری و شرکتی برای حسابداری، جلسات و کار طولانی؛ مدل‌های ThinkPad، Latitude و EliteBook با قیمت و مشخصات کامل.",
    intro: [
      "لپ‌تاپ اداری باید پایدار و کم‌مصرف باشد. باتری خوب و بدنهٔ مقاوم برای استفادهٔ طولانی مهم است.",
      "در این صفحه مدل‌های اداری را با قیمت می‌بینید. امکان خرید عمده هم وجود دارد.",
    ],
    match: (product) =>
      /اداری|شرکتی|thinkpad|latitude|elitebook|probook|vostro|تینک\s*پد|لتیتود/i.test(`${text(product)} ${usage(product)}`),
    faq: [
      { q: "برای حسابداری چه مشخصاتی لازم است؟", a: "پردازندهٔ میان‌رده، ۸ تا ۱۶ گیگ رم و حافظهٔ SSD کافی است." },
      { q: "خرید عمده برای شرکت انجام می‌شود؟", a: "بله. برای تعداد بالا با پشتیبانی تماس بگیرید." },
      { q: "گارانتی مدل‌های اداری چطور است؟", a: "گارانتی هر کالا در صفحهٔ محصول نوشته شده است." },
    ],
  },
  {
    slug: "stock",
    h1: "لپ‌تاپ استوک با مهلت تست",
    title: "قیمت و خرید لپ‌تاپ استوک و کارکرده | OptiBid",
    description:
      "خرید لپ‌تاپ استوک و کارکرده با قیمت مناسب، مهلت تست و مشخصات دقیق؛ بررسی وضعیت بدنه و قطعات پیش از خرید از OptiBid.",
    intro: [
      "لپ‌تاپ استوک یعنی کالای کارکردهٔ سالم. قیمت پایین‌تر و کیفیت قابل قبول، دلیل محبوبیت آن است.",
      "در این صفحه وضعیت و مشخصات هر کالا آمده است. مهلت تست کمک می‌کند مطمئن خرید کنید.",
    ],
    match: (product) => /استوک|کارکرده|used|stock/i.test(`${text(product)} ${usage(product)}`) || String(product.specs?.["وضعیت"] || "").includes("استوک"),
    faq: [
      { q: "استوک به چه معناست؟", a: "کالایی که استفاده شده ولی سالم است. قطعات بازرسی و تمیز شده‌اند." },
      { q: "مهلت تست چقدر است؟", a: "مدت مهلت تست در صفحهٔ محصول و شرایط سفارش آمده است." },
      { q: "قطعات استوک گارانتی دارند؟", a: "بله. گارانتی فروشگاهی برای هر کالا مشخص شده است." },
    ],
  },
];

function findTopic(slug: string) {
  return topics.find((item) => item.slug === slug);
}

export function generateStaticParams() {
  return topics.map((topic) => ({ topic: topic.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ topic: string }>;
}): Promise<Metadata> {
  const { topic: slug } = await params;
  const topic = findTopic(slug);
  if (!topic)
    return buildSeoMetadata({
      title: "صفحه پیدا نشد | OptiBid",
      description: "این صفحه در OptiBid وجود ندارد.",
      path: `/laptop/${slug}`,
      robots: { index: false, follow: true },
    });
  return buildSeoMetadata({ title: topic.title, description: topic.description, path: `/laptop/${topic.slug}` });
}

function priceLabel(value: number) {
  return `${Number(value || 0).toLocaleString("fa-IR")} تومان`;
}

export default async function LaptopTopicPage({ params }: { params: Promise<{ topic: string }> }) {
  const { topic: slug } = await params;
  const topic = findTopic(slug);
  if (!topic) notFound();

  const data = await getOptiBidData();
  const products = data.storeProducts
    .filter((product) => product.isActive !== false && isLaptopCatalogProduct(product) && topic.match(product))
    .slice(0, 24);

  const breadcrumbs = [
    { name: "خانه", url: "/" },
    { name: "فروشگاه لپ‌تاپ", url: "/shop?category=laptop" },
    { name: topic.h1, url: `/laptop/${topic.slug}` },
  ];
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: topic.faq.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
  const itemListJsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: topic.h1,
    itemListElement: products.map((product, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: absoluteUrl(`/shop/${product.slug}`),
      name: product.title,
    })),
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbJsonLd(breadcrumbs)) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(faqJsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(itemListJsonLd) }} />

      <nav className="text-xs font-bold text-slate-500">
        <Link href="/" className="hover:text-rose-600">خانه</Link>
        <span className="mx-2">›</span>
        <Link href="/shop?category=laptop" className="hover:text-rose-600">فروشگاه لپ‌تاپ</Link>
        <span className="mx-2">›</span>
        <span className="text-slate-700">{topic.h1}</span>
      </nav>

      <h1 className="mt-4 text-3xl font-black text-slate-900">{topic.h1}</h1>
      <div className="mt-3 max-w-3xl space-y-2 text-sm leading-8 text-slate-600">
        {topic.intro.map((paragraph) => (
          <p key={paragraph.slice(0, 20)}>{paragraph}</p>
        ))}
      </div>

      {products.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm font-bold text-slate-500">
          در این دسته فعلاً کالایی موجود نیست.{" "}
          <Link href="/shop?category=laptop" className="text-rose-600">همه لپ‌تاپ‌ها</Link> را ببینید.
        </div>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {products.map((product) => (
            <Link
              key={product.id}
              href={`/shop/${product.slug}`}
              className="group rounded-2xl border border-slate-200 bg-white p-3 transition hover:-translate-y-1 hover:shadow-lg"
            >
              <div className="grid h-36 place-items-center overflow-hidden rounded-xl bg-slate-50">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={product.imageUrl || product.imageUrls?.[0] || "/hero-laptop.webp"}
                  alt={`تصویر ${product.title}`}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-contain p-2"
                />
              </div>
              <div className="mt-3 line-clamp-2 min-h-10 text-sm font-black text-slate-900 group-hover:text-rose-600">
                {product.title}
              </div>
              <div className="mt-2 text-sm font-black text-slate-800">{priceLabel(product.price)}</div>
            </Link>
          ))}
        </div>
      )}

      <section className="mt-10 rounded-3xl border border-slate-200 bg-white p-6">
        <h2 className="text-xl font-black text-slate-900">پرسش‌های متداول</h2>
        <div className="mt-4 space-y-4">
          {topic.faq.map((item) => (
            <div key={item.q}>
              <h3 className="text-sm font-black text-slate-800">{item.q}</h3>
              <p className="mt-1 text-sm leading-7 text-slate-600">{item.a}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-sm font-black text-slate-700">دسته‌های مرتبط</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {topics
            .filter((item) => item.slug !== topic.slug)
            .map((item) => (
              <Link
                key={item.slug}
                href={`/laptop/${item.slug}`}
                className="rounded-full bg-slate-100 px-4 py-2 text-xs font-black text-slate-700 hover:bg-rose-50 hover:text-rose-600"
              >
                {item.h1.split("؛")[0]}
              </Link>
            ))}
        </div>
      </section>
    </div>
  );
}
