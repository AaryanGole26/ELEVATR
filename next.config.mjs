/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Hides the floating Next.js badge in development. Errors still show.
  devIndicators: false,
  typedRoutes: true,
  // These must run as plain Node modules rather than being bundled.
  serverExternalPackages: ["pdfjs-dist", "nodemailer", "pg"],
  // The resume tools have their own lockfile, so the project root is stated rather than guessed.
  turbopack: { root: import.meta.dirname },
  // The resume tools are plain files in public/tools.
  async rewrites() {
    return [{ source: "/tools", destination: "/tools/index.html" }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Interview links carry a token in the query string: never send it to other sites.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }
        ]
      },
      // The recruiter's page shows the resume in a frame. Later rules win, so this one stays last.
      { source: "/api/resumes/:id/file", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] }
    ];
  }
};

export default nextConfig;
