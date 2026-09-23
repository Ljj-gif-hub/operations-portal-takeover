import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "多平台聚合上架 | Listing Studio",
  description: "通过公司 SKU 读取产品资料并发布到 TikTok、SHEIN、Walmart 和美客多店铺。",
};

export default function ListingLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
