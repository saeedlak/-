import React from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  ClipboardEdit,
  FileSpreadsheet,
  FileText,
  Layers,
  Lock,
  Printer,
  Settings2,
  Shield,
  TableProperties,
  Users,
  Wallet,
} from 'lucide-react';
import type { PageId } from '../types/payroll';
import { CollapsibleCard } from './CollapsibleCard';

interface HelpGuidePageProps {
  onNavigate: (pageId: PageId) => void;
}

interface GuideStepItem {
  step: string;
  pageId: PageId;
  title: string;
  summary: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  howToInput: string[];
  howToExport: string[];
}

const GUIDE_SECTIONS: GuideStepItem[] = [
  {
    step: '۱',
    pageId: 'employees',
    title: 'مشخصات کارمندان (تعریف، ورود و خروجی اکسل)',
    summary:
      'ثبت و نگهداری اطلاعات هویتی، تماس، شماره حساب، محل خدمت، نوع قرارداد (رسمی، بازنشسته، ماده ۲۸، ماده ۳۸، شرکتی سروش) و سوابق تغییرات هر کارمند.',
    icon: Users,
    howToInput: [
      'با دکمه «ثبت کارمند جدید» اطلاعات کارمند را دستی وارد کنید یا از دکمه «ورود کارمندان از اکسل (.xlsx)» برای بارگذاری گروهی استفاده کنید.',
      'در صورت تکراری بودن شماره کارمندی، کد ملی، شماره حساب یا نام کارمند در فایل اکسل، سیستم به‌صورت خودکار اطلاعات همان کارمند را بروزرسانی می‌کند و ردیف‌های جدید را اضافه می‌نماید.',
      'تیک حق تاهل و حق اولاد بر اساس وضعیت تاهل و تعداد فرزند به‌صورت خودکار هماهنگ می‌شود.',
    ],
    howToExport: [
      'در سمت راست نوار اکسل می‌توانید «گزارش‌ساز اکسل انتخابی» را باز کنید، ستون‌های دلخواه را تیک بزنید، ترتیب آن‌ها را تغییر دهید و خروجی بگیرید.',
      'دکمه «خروجی اکسل کارمندان (.xlsx)» تمام ۲۱ ستون کامل پرونده پرسنل را برای ویرایش یا آرشیو تولید می‌کند.',
    ],
  },
  {
    step: '۲',
    pageId: 'payroll-data',
    title: 'مقدار اطلاعات (کارکرد متغیر و اضافه‌کاری ماهانه)',
    summary:
      'ثبت کارکرد ماهانه، ساعات اضافه‌کاری، تعطیل‌کاری، شب‌کاری، غیبت، ماموریت، پاداش، مساعده و سایر کسورات هر دوره.',
    icon: ClipboardEdit,
    howToInput: [
      'ابتدا ماه و سال دوره را از نوار بالای صفحه انتخاب کنید؛ سپس اعداد کارکرد یا ساعات اضافه هر کارمند را مستقیم در جدول ثبت کنید یا از ورود اکسل استفاده نمایید.',
      'برای تکمیل سریع، دکمه «پر کردن استاندارد ماه» کارکرد پیش‌فرض دوره را برای همه افراد فعال اعمال می‌کند.',
    ],
    howToExport: [
      'فایل اکسل کارکرد دوره قابل خروجی و بارگذاری مجدد است تا تغییرات انبوه به‌راحتی در اکسل انجام شود.',
    ],
  },
  {
    step: '۳',
    pageId: 'employment-decrees',
    title: 'احکام استخدامی و مبنای روزانه',
    summary:
      'تنظیم حقوق پایه حکم، پایه سنوات ماهانه/روزانه، حق‌الزحمه روزانه و نحوه محاسبه کارکرد ویژه قراردادهای ماده ۲۸ و شرکتی سروش.',
    icon: FileText,
    howToInput: [
      'برای هر کارمند مبالغ حکم را ثبت یا بروزرسانی کنید و تیک «ثبت در حکم» را مدیریت نمایید.',
      'در قراردادهای ماده ۲۸ و سروش، کارکرد روزانه از نسبت حقوق پرداختی به نرخ روزانه حکم نیز به‌صورت خودکار استخراج می‌شود.',
    ],
    howToExport: [
      'تمام تغییرات حکم بلافاصله در محاسبه حقوق پایه و نرخ اضافه‌کاری فیش همان دوره و دوره‌های باز لحاظ می‌شود.',
    ],
  },
  {
    step: '۴',
    pageId: 'loans-settings',
    title: 'مدیریت کسورات، وام‌ها و تنظیمات حقوق و بیمه',
    summary:
      'ثبت وام و اقساط ماهانه پرسنل (با نمایش سه‌رقم سه‌رقم)، تنظیم نرخ بیمه تامین اجتماعی، ضرایب اضافه‌کاری قانون کار، پلکان مالیاتی و شمول اضافه‌کاری هر کارمند.',
    icon: Settings2,
    howToInput: [
      'در بخش «مدیریت وام کارمندان» با زدن «ثبت وام جدید»، مبلغ کل، قسط ماهانه و مانده به‌صورت خودکار سه‌رقم سه‌رقم (مانند 25,000,000) جدا می‌شود.',
      'در تب «تنظیمات حقوق، بیمه و مالیات» می‌توانید اعداد پایه سالانه، اقلام مشمول بیمه و نحوه محاسبه اضافه‌کاری قانون کار را ویرایش و برای سال مورد نظر ثبت کنید.',
    ],
    howToExport: [
      'اقساط وام‌های فعال در هر دوره به‌طور خودکار در ستون قسط وام فیش حقوقی اعمال می‌شوند.',
    ],
  },
  {
    step: '۵',
    pageId: 'manual-salary-2',
    title: 'پرداخت حقوق دستی ۲ (ورود ۵ ستونه و گزارش‌ساز دلخواه)',
    summary:
      'ثبت مبالغ حقوق دستی یا جایگزین فیش ماه، تفکیک معاونت‌ها/محل خدمت، مشاهده لیست حق شیفت و طراحی هر نوع خروجی اکسل مطابق سلیقه خودتان.',
    icon: TableProperties,
    howToInput: [
      'مدل پیش‌فرض ورود از اکسل به ترتیب ۵ ستون «ردیف | نام | نام خانوادگی | مبلغ | محل خدمت» است (فایل‌های ۴ ستونه قدیمی و ۱۴ ستونه جامع نیز همچنان پشتیبانی می‌شوند).',
      'دکمه «خروجی مدل ورودی پیش‌فرض (.xlsx)» دقیقاً همین ساختار ۵ ستونه را برای پر کردن در اکسل به شما می‌دهد.',
    ],
    howToExport: [
      'دکمه «گزارش‌ساز اکسل دلخواه» را بزنید تا هر ترکیبی از ستون‌ها (کد پرسنلی، نام، قرارداد، مبلغ، محل خدمت، شماره حساب، زیان‌آور، ایاب و ذهاب، کسورات و...) را با ترتیب دلخواه انتخاب و خروجی بگیرید.',
      'همچنین دکمه‌های آماده «خروجی جامع ۱۴ ستونه»، «خروجی اکسل جدولی» و «خروجی حق شیفت» در دسترس است.',
    ],
  },
  {
    step: '۶',
    pageId: 'salary-tiers',
    title: 'پرداخت و مقدار حقوق (۸ ردیف سازمانی)',
    summary:
      'توزیع حقوق کارمندان میان ۸ ردیف سازمانی (تولید صدا، تامین پخش صدا، تعمیر و پخش سیما، تولید سیما جیم، متمرکز و پاداش، تولید سیمادار، خبر، فضای مجازی) و ردیف‌های سفارشی.',
    icon: Layers,
    howToInput: [
      'مبالغ هر واحد را مستقیم در جدول ویرایش کنید یا با خروجی اکسل ۸ ردیفه در اکسل تکمیل کرده و دوباره بارگذاری نمایید.',
    ],
    howToExport: [
      'خروجی اکسل ۸ ردیفه به‌صورت خودکار با ورود مجدد همین صفحه و پرداخت حقوق دستی همگام‌سازی می‌شود.',
    ],
  },
  {
    step: '۷',
    pageId: 'final-payments',
    title: 'پرداخت نهایی هر کارمند و حواله بانکی',
    summary:
      'مشاهده تجمیع نهایی ناخالص، کسورات و خالص قابل پرداخت هر کارمند با تفکیک شماره حساب و نام بانک.',
    icon: Wallet,
    howToInput: [
      'اطلاعات این صفحه به‌صورت خودکار از احکام، کارکرد ماهانه، وام‌ها و پرداخت‌های دستی جمع‌بندی می‌شود.',
    ],
    howToExport: [
      'با «خروجی اکسل پرداخت نهایی» لیست کامل واریزی بانکی همراه با جمع کل دریافت کنید.',
    ],
  },
  {
    step: '۸',
    pageId: 'payslips',
    title: 'فیش حقوقی ماهانه، چاپ و ورود/خروجی اکسل',
    summary:
      'مشاهده فیش ۱۲ ماهه هر کارمند یا فیش‌های یک ماه همه پرسنل، چاپ مستقیم تکی/گروهی (یا باز کردن در تب مستقل)، خروجی اکسل تکی/گروهی و ورود مجدد از اکسل.',
    icon: Printer,
    howToInput: [
      'در بالای صفحه دکمه «ورود از اکسل (.xlsx)» را بزنید؛ سیستم هم فایل فیش تکی رسمی و هم فایل جدول گروهی فیش‌ها (حتی چندماهه با ستون دوره) را خوانده و کارکرد، اضافه‌کاری، مزایا و کسورات را اعمال می‌کند.',
    ],
    howToExport: [
      'دکمه «خروجی اکسل فیش‌ها (.xlsx)» فیش‌های نمای فعلی را یکجا به اکسل می‌برد و دکمه «اکسل» کنار هر فیش، فیش رسمی چهارستونه همان کارمند را دانلود می‌کند.',
      'با زدن دکمه «چاپ» هم دیالوگ چاپ مرورگر باز می‌شود و هم پیش‌نمایش چاپی A4 با دکمه‌های «باز کردن در تب مستقل» و «دانلود فایل چاپی» نمایش داده می‌شود.',
    ],
  },
  {
    step: '۹',
    pageId: 'reports',
    title: 'گزارش‌دهی جامع، گزارش‌ساز پارامتریک و بکاپ',
    summary:
      'گزارش کلی لیست حقوق دوره، تحلیل هزینه‌های دپارتمان، گزارش‌ساز پارامتریک ذخیره قالب‌ها، و پشتیبان‌گیری کامل سامانه.',
    icon: BarChart3,
    howToInput: [
      'از منوی کناری سمت راست یا بخش گزارش‌دهی می‌توانید همیشه با «بکاپ‌گیری» یک فایل JSON کامل از کل اطلاعات بگیرید و در «استفاده از بکاپ» بازیابی کنید.',
    ],
    howToExport: [
      'فایل‌های خروجی گزارش جامع اکسل، CSV و ۳ ستونه حسابداری از همین صفحه قابل دریافت هستند.',
    ],
  },
  {
    step: '۱۰',
    pageId: 'user-management',
    title: 'مدیریت کاربری، دسترسی و بستن دوره مالی',
    summary:
      'تعریف کاربران با سطح دسترسی مجزا و قفل‌کردن دوره مالی پس از تایید نهایی حقوق ماه.',
    icon: Shield,
    howToInput: [
      'مدیر سیستم می‌تواند برای هر همکار دسترسی بخش‌های خاص (مثل ورود کارکرد یا فقط مشاهده گزارش‌ها) را تنظیم کند.',
    ],
    howToExport: [
      'با زدن «بستن و قفل دوره / ماه بعد» در نوار بالا، اسنپ‌شات همان ماه قفل شده و اطلاعات به ماه جدید منتقل می‌شود.',
    ],
  },
];

export const HelpGuidePage: React.FC<HelpGuidePageProps> = ({ onNavigate }) => {
  return (
    <div className="space-y-6">
      {/* Intro Hero Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-md text-xs font-semibold">
            <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>راهنمای گام‌به‌گام سامانه حقوق و دستمزد</span>
          </div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            نحوه ورود اطلاعات، کار با فرم‌ها و دریافت خروجی اکسل و چاپی
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 leading-6 max-w-3xl">
            در این راهنما توضیح مختصر هر بخش، ترتیب پیشنهادی ثبت اطلاعات ماهانه و روش دریافت گزارش‌ها آورده شده است. با کلیک روی دکمه هر کارت می‌توانید مستقیماً وارد همان بخش شوید.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 shrink-0 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
            <div className="text-slate-500">گام ۱ تا ۴</div>
            <div className="font-bold text-slate-900 mt-0.5">پرسنل، احکام و وام</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
            <div className="text-slate-500">گام ۵ تا ۷</div>
            <div className="font-bold text-slate-900 mt-0.5">دستی، ردیف‌ها و نهایی</div>
          </div>
          <div className="bg-teal-50 border border-teal-200 rounded-lg px-3 py-2.5 col-span-2 sm:col-span-1">
            <div className="text-teal-700">گام ۸ تا ۱۰</div>
            <div className="font-bold text-teal-950 mt-0.5">فیش، گزارش و بکاپ</div>
          </div>
        </div>
      </div>

      {/* Quick Workflow Summary */}
      <CollapsibleCard
        title="مسیر سریع اجرای حقوق ماهانه (خلاصه ۴ مرحله)"
        subtitle="پیشنهاد مسیر استاندارد از ابتدای ماه تا صدور فیش و قفل دوره"
        accent="teal"
        defaultOpen={true}
        resizable={false}
        bodyClassName="p-4 sm:p-5"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5">
            <div className="font-bold text-teal-800">۱. تکمیل پرونده پرسنل</div>
            <p className="text-slate-600 leading-5">
              اطلاعات کارمندان و نوع قرارداد را ثبت یا از اکسل وارد کنید (تکراری‌ها خودکار بروزرسانی می‌شوند).
            </p>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5">
            <div className="font-bold text-teal-800">۲. کارکرد، احکام و وام</div>
            <p className="text-slate-600 leading-5">
              کارکرد ماهانه، احکام روزانه/سنوات، وام‌ها و تنظیمات بیمه و مالیات سال را بررسی و ذخیره کنید.
            </p>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5">
            <div className="font-bold text-teal-800">۳. مبالغ دستی و پرداخت نهایی</div>
            <p className="text-slate-600 leading-5">
              در «پرداخت حقوق دستی ۲» فایل ۵ ستونه (ردیف، نام، نام خانوادگی، مبلغ، محل خدمت) را وارد و با گزارش‌ساز دلخواه خروجی بگیرید.
            </p>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5">
            <div className="font-bold text-teal-800">۴. صدور فیش، چاپ و بکاپ</div>
            <p className="text-slate-600 leading-5">
              فیش‌ها را چاپ یا به اکسل منتقل کنید؛ سپس در انتهای ماه دوره را قفل و بکاپ JSON ذخیره نمایید.
            </p>
          </div>
        </div>
      </CollapsibleCard>

      {/* Module Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {GUIDE_SECTIONS.map((item) => {
          const Icon = item.icon;
          return (
            <section
              key={item.pageId}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs flex flex-col"
            >
              <div className="px-4 sm:px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" aria-hidden={true} />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-900 truncate">
                      {item.step}. {item.title}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(item.pageId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 bg-white hover:bg-teal-50 border border-teal-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <span>ورود به بخش</span>
                  <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>

              <div className="p-4 sm:p-5 space-y-3 text-xs flex-1">
                <p className="text-slate-600 leading-5">{item.summary}</p>

                <div className="bg-slate-50/70 border border-slate-200/80 rounded-lg p-3 space-y-1.5">
                  <div className="font-bold text-slate-800 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                    <span>نحوه ثبت و ورود اطلاعات:</span>
                  </div>
                  <ul className="space-y-1 text-slate-600 list-disc pr-4 leading-5">
                    {item.howToInput.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>

                <div className="bg-emerald-50/40 border border-emerald-200/70 rounded-lg p-3 space-y-1.5">
                  <div className="font-bold text-emerald-900 flex items-center gap-1.5">
                    <FileSpreadsheet
                      className="w-3.5 h-3.5 text-emerald-700"
                      aria-hidden="true"
                    />
                    <span>نحوه گزارش‌گیری و خروجی:</span>
                  </div>
                  <ul className="space-y-1 text-slate-700 list-disc pr-4 leading-5">
                    {item.howToExport.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Tip Footer */}
      <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 flex items-start gap-3 text-xs text-amber-950">
        <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="leading-5">
          <strong>نکته مهم نگهداری اطلاعات:</strong> تمامی اطلاعات به‌صورت خودکار در مرورگر و دستگاه شما ذخیره می‌شوند. برای اطمینان بیشتر پیش از بستن دوره یا تغییر سیستم، از دکمه <strong>«بکاپ‌گیری»</strong> در پایین منوی کناری نسخه پشتیبان JSON تهیه کنید.
        </div>
      </div>
    </div>
  );
};
