export async function getServerIp(): Promise<string> {
  const urls = [
    "http://100.100.100.200/latest/meta-data/eipv4",
    "http://100.100.100.200/latest/meta-data/private-ipv4",
  ];

  for (const url of urls) {
    try {
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), 1000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(id);
      if (!res.ok) continue;
      const text = (await res.text()).trim();
      if (text) return text;
    } catch {
      // ignore
    }
  }

  return "<服务器IP>";
}

