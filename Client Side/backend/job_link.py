"""Reads a job title and description from a public job page.

Most job sites publish the listing as structured data (schema.org JobPosting) for search engines, so
that is read first. Otherwise the page's main text is used. Sites that don't allow this are left alone.
"""
import html
import ipaddress
import json
import re
import socket
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup

MAX_BYTES = 3 * 1024 * 1024
MAX_REDIRECTS = 4
MIN_DESCRIPTION = 200
CLOSED_SITES = {"linkedin.com": "LinkedIn", "glassdoor.com": "Glassdoor", "glassdoor.co.in": "Glassdoor"}


class LinkError(ValueError):
    """The message is shown to the person, so it always says what to do next."""


def _is_public(address):
    ip = ipaddress.ip_address(address)
    return ip.is_global and not ip.is_multicast


def is_public_http_url(url):
    """Only public addresses: a link must never be able to reach this server's own network."""
    try:
        parts = urlparse(url)
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.username:
            return False
        port = parts.port or (443 if parts.scheme == "https" else 80)
        return port in (80, 443) and all(_is_public(info[4][0]) for info in socket.getaddrinfo(parts.hostname, port))
    except (ValueError, OSError):
        return False


def _fetch(url):
    for _ in range(MAX_REDIRECTS):
        if not is_public_http_url(url):
            raise LinkError("That doesn't look like a public job link. Paste the description instead.")
        try:
            with requests.get(url, timeout=12, stream=True, allow_redirects=False,
                              headers={"User-Agent": "ElevatrResumeTools/1.0 (reads one job page at a visitor's request)", "Accept": "text/html"}) as response:
                # The name could resolve to somewhere else between the check and the connection.
                connection = getattr(response.raw, "_connection", None)
                peer = getattr(connection, "sock", None)
                if peer is not None and not requests.utils.get_environ_proxies(url) and not _is_public(peer.getpeername()[0]):
                    raise LinkError("That doesn't look like a public job link. Paste the description instead.")
                if response.is_redirect:
                    url = urljoin(url, response.headers["location"])
                    continue
                if not response.ok or "html" not in response.headers.get("content-type", ""):
                    raise LinkError("That site didn't let us read the page. Paste the description instead.")
                body = response.raw.read(MAX_BYTES, decode_content=True)
                return body.decode(response.encoding or "utf-8", errors="replace")
        except requests.RequestException as exc:
            raise LinkError("We couldn't reach that page. Paste the description instead.") from exc
    raise LinkError("That link redirects too many times. Paste the description instead.")


def _text(markup):
    soup = BeautifulSoup(html.unescape(markup), "html.parser")
    for item in soup.find_all("li"):
        item.insert_before("\n- ")
    for block in soup.find_all(["p", "br", "div", "h1", "h2", "h3", "h4", "ul", "ol", "section"]):
        block.insert_before("\n")
    lines = (re.sub(r"\s+", " ", line).strip() for line in soup.get_text().split("\n"))
    return re.sub(r"\n-\s*\n", "\n- ", "\n".join(line for line in lines if line))


def _find_posting(data):
    if isinstance(data, list):
        return next((found for item in data if (found := _find_posting(item))), None)
    if isinstance(data, dict):
        kind = data.get("@type")
        if kind == "JobPosting" or (isinstance(kind, list) and "JobPosting" in kind):
            return data
        return _find_posting(data.get("@graph"))
    return None


def parse_job_page(markup):
    soup = BeautifulSoup(markup, "html.parser")
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            posting = _find_posting(json.loads(script.string or ""))
        except ValueError:
            continue
        if posting and posting.get("description"):
            return {"title": _text(str(posting.get("title", ""))), "description": _text(str(posting["description"]))}

    for noise in soup(["script", "style", "nav", "header", "footer", "form", "aside", "noscript"]):
        noise.decompose()
    heading = soup.find("h1")
    main = soup.find("main") or soup.find("article") or soup.body
    return {"title": heading.get_text(" ", strip=True) if heading else "", "description": _text(str(main)) if main else ""}


def read_job_link(url):
    url = url.strip()
    if not re.match(r"^https?://", url, re.I):
        url = f"https://{url}"
    host = (urlparse(url).hostname or "").lower()
    closed = next((name for domain, name in CLOSED_SITES.items() if host == domain or host.endswith(f".{domain}")), None)
    if closed:
        raise LinkError(f"{closed} doesn't allow other sites to read its listings. Copy the description from there and paste it below.")
    job = parse_job_page(_fetch(url))
    if len(job["description"]) < MIN_DESCRIPTION:
        raise LinkError("We couldn't find the job description on that page. Paste it instead.")
    return {"title": job["title"][:150], "description": job["description"][:20_000]}
