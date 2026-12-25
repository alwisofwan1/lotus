(() => {
  const previous = window.__lotusBrowserAnnotationOverlay;
  if (previous && typeof previous.destroy === "function") previous.destroy();

  const style = document.createElement("style");
  style.dataset.lotusAnnotation = "style";
  style.textContent = `
    [data-lotus-annotation-root] {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      cursor: crosshair;
      pointer-events: auto;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    [data-lotus-annotation-toolbar] {
      position: fixed;
      left: 12px;
      top: 12px;
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid rgba(250, 204, 21, 0.32);
      border-radius: 7px;
      background: rgba(12, 12, 13, 0.88);
      color: #fef3c7;
      padding: 6px 8px;
      font-size: 11px;
      line-height: 1;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.38);
      backdrop-filter: blur(14px);
    }
    [data-lotus-annotation-hover],
    [data-lotus-annotation-draft] {
      position: fixed;
      border: 1px solid rgba(96, 165, 250, 0.95);
      background: rgba(59, 130, 246, 0.08);
      box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.5), 0 0 24px rgba(59, 130, 246, 0.22);
      border-radius: 4px;
      pointer-events: none;
    }
    [data-lotus-annotation-draft] {
      border-color: rgba(250, 204, 21, 0.95);
      background: rgba(250, 204, 21, 0.12);
      box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.5), 0 0 24px rgba(250, 204, 21, 0.18);
    }
    [data-lotus-annotation-selected] {
      position: fixed;
      border: 1px solid rgba(250, 204, 21, 0.95);
      background: rgba(250, 204, 21, 0.08);
      box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.5), 0 0 24px rgba(250, 204, 21, 0.16);
      border-radius: 4px;
      pointer-events: none;
    }
    [data-lotus-annotation-label] {
      position: fixed;
      transform: translateY(-100%);
      border: 1px solid rgba(96, 165, 250, 0.75);
      border-radius: 4px 4px 0 0;
      background: rgba(37, 99, 235, 0.9);
      color: white;
      padding: 2px 5px;
      font-size: 10px;
      font-weight: 600;
      line-height: 1.2;
      pointer-events: none;
      max-width: 260px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    [data-lotus-annotation-composer] {
      position: fixed;
      z-index: 2147483647;
      width: min(420px, calc(100vw - 32px));
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 12px;
      background: rgba(18, 18, 20, 0.94);
      color: rgba(255, 255, 255, 0.92);
      padding: 10px;
      box-shadow: 0 18px 60px rgba(0, 0, 0, 0.42);
      backdrop-filter: blur(16px);
      cursor: default;
    }
    [data-lotus-annotation-composer][hidden] {
      display: none;
    }
    [data-lotus-annotation-tag] {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border-radius: 7px;
      background: rgba(96, 165, 250, 0.16);
      color: #bfdbfe;
      padding: 4px 7px;
      font-size: 12px;
      font-weight: 600;
      line-height: 1;
      max-width: 100%;
    }
    [data-lotus-annotation-input-row] {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 8px;
    }
    [data-lotus-annotation-input] {
      min-width: 0;
      flex: 1;
      border: 0;
      outline: none;
      background: transparent;
      color: rgba(255, 255, 255, 0.92);
      font-size: 13px;
      line-height: 20px;
    }
    [data-lotus-annotation-input]::placeholder {
      color: rgba(255, 255, 255, 0.35);
    }
    [data-lotus-annotation-submit] {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
      border: 0;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.28);
      color: white;
      font-size: 17px;
      line-height: 1;
      cursor: pointer;
    }
  `;
  document.documentElement.appendChild(style);

  const root = document.createElement("div");
  root.dataset.lotusAnnotationRoot = "true";
  const toolbar = document.createElement("div");
  toolbar.dataset.lotusAnnotationToolbar = "true";
  toolbar.textContent = "Click an element or drag a region. Toggle Annotate to stop.";
  const hoverBox = document.createElement("div");
  hoverBox.dataset.lotusAnnotationHover = "true";
  const label = document.createElement("div");
  label.dataset.lotusAnnotationLabel = "true";
  const draft = document.createElement("div");
  draft.dataset.lotusAnnotationDraft = "true";
  draft.hidden = true;
  const selectedLayer = document.createElement("div");
  selectedLayer.dataset.lotusAnnotationSelectedLayer = "true";
  const composer = document.createElement("div");
  composer.dataset.lotusAnnotationComposer = "true";
  composer.hidden = true;
  const composerTag = document.createElement("div");
  composerTag.dataset.lotusAnnotationTag = "true";
  const composerRow = document.createElement("div");
  composerRow.dataset.lotusAnnotationInputRow = "true";
  const composerInput = document.createElement("input");
  composerInput.dataset.lotusAnnotationInput = "true";
  composerInput.placeholder = "Describe the change or press Enter to add to chat";
  const composerSubmit = document.createElement("button");
  composerSubmit.type = "button";
  composerSubmit.dataset.lotusAnnotationSubmit = "true";
  composerSubmit.textContent = "↑";
  composerSubmit.setAttribute("aria-label", "Add browser annotation to chat");
  composerRow.append(composerInput, composerSubmit);
  composer.append(composerTag, composerRow);
  root.append(toolbar, selectedLayer, hoverBox, label, draft, composer);
  document.documentElement.appendChild(root);

  let start = null;
  let dragging = false;
  let lastElement = null;
  let pendingPayload = null;
  let pendingElement = null;

  const destroy = () => {
    document.removeEventListener("keydown", onKeyDown, true);
    root.removeEventListener("mousemove", onMouseMove, true);
    root.removeEventListener("mousedown", onMouseDown, true);
    root.removeEventListener("mouseup", onMouseUp, true);
    root.removeEventListener("mouseleave", onMouseLeave, true);
    root.remove();
    style.remove();
    if (window.__lotusBrowserAnnotationOverlay?.destroy === destroy) {
      delete window.__lotusBrowserAnnotationOverlay;
    }
  };

  const isComposerTarget = (target) => target instanceof Element && Boolean(target.closest("[data-lotus-annotation-composer]"));
  const isAnnotationSubmitKey = (event) => (event.key === "Enter" || event.key === "NumpadEnter") && !event.shiftKey && !event.isComposing;

  const attrSelector = (name, value) => `[${name}=${JSON.stringify(String(value))}]`;
  const safeIdent = (value) => {
    const normalized = String(value || "");
    return /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(normalized) ? normalized : "";
  };

  const elementAt = (x, y) => {
    root.style.pointerEvents = "none";
    let element = document.elementFromPoint(x, y);
    while (element && element.shadowRoot) {
      const deeper = element.shadowRoot.elementFromPoint(x, y);
      if (!deeper || deeper === element) break;
      element = deeper;
    }
    root.style.pointerEvents = "auto";
    return element instanceof HTMLElement ? element : null;
  };

  const elementArea = (element) => {
    if (!element) return Number.POSITIVE_INFINITY;
    const rect = element.getBoundingClientRect();
    return Math.max(1, rect.width) * Math.max(1, rect.height);
  };

  const bestElementForRect = (rect, endX, endY) => {
    const candidates = [
      elementAt(rect.x + rect.width / 2, rect.y + rect.height / 2),
      elementAt(endX, endY),
      elementAt(rect.x + 1, rect.y + 1),
      elementAt(rect.x + rect.width - 1, rect.y + rect.height - 1),
    ].filter(Boolean);
    if (!candidates.length) return null;
    return candidates.sort((left, right) => elementArea(left) - elementArea(right))[0];
  };

  const selectorFor = (element) => {
    if (!element) return "browser-preview";
    if (element.id) {
      const safeId = safeIdent(element.id);
      return safeId ? "#" + safeId : attrSelector("id", element.id);
    }
    const testId = element.getAttribute("data-testid") || element.getAttribute("data-test");
    if (testId) return attrSelector("data-testid", testId);
    const parts = [];
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.body) {
      let part = current.tagName.toLowerCase();
      const classes = Array.from(current.classList || []).map(safeIdent).filter(Boolean).slice(0, 2);
      if (classes.length) part += "." + classes.join(".");
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((child) => child.tagName === current.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      }
      parts.unshift(part);
      if (parts.length >= 4) break;
      current = parent;
    }
    return parts.join(" > ") || element.tagName.toLowerCase();
  };

  const labelFor = (element) => {
    if (!element) return "Browser region";
    const aria = element.getAttribute("aria-label");
    const text = (aria || readElementText(element)).replace(/\\s+/g, " ").trim();
    return text ? `${element.tagName.toLowerCase()}: ${text.slice(0, 72)}` : element.tagName.toLowerCase();
  };

  const readElementText = (element) => {
    if (!element) return "";
    const value = "value" in element ? element.value : "";
    const placeholder = element.getAttribute("placeholder") || "";
    const aria = element.getAttribute("aria-label") || "";
    const title = element.getAttribute("title") || "";
    const name = element.getAttribute("name") || "";
    const text = element.innerText || element.textContent || "";
    return (value || placeholder || aria || title || text || name || "").replace(/\\s+/g, " ").trim().slice(0, 500);
  };

  const summarizeElement = (element) => {
    if (!element) return [];
    const summary = [];
    const tag = element.tagName.toLowerCase();
    const role = element.getAttribute("role");
    summary.push(role ? `element: ${tag} role=${role}` : `element: ${tag}`);

    const images = Array.from(element.matches("img") ? [element] : element.querySelectorAll("img")).slice(0, 6);
    if (images.length) {
      summary.push(`images: ${images.length} visible sample${images.length === 1 ? "" : "s"}`);
      for (const image of images.slice(0, 4)) {
        const alt = image.getAttribute("alt") || image.getAttribute("aria-label") || "";
        const src = image.currentSrc || image.src || "";
        const srcLabel = src ? src.split("?")[0].split("/").slice(-2).join("/") : "";
        summary.push(`image: ${alt || srcLabel || "untitled image"}`);
      }
    }

    const links = Array.from(element.matches("a") ? [element] : element.querySelectorAll("a"))
      .map((link) => (link.innerText || link.textContent || link.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 5);
    if (links.length) summary.push(`links/buttons: ${links.join(" | ")}`);

    const buttons = Array.from(element.matches("button,input[type='button'],input[type='submit']") ? [element] : element.querySelectorAll("button,input[type='button'],input[type='submit']"))
      .map(readElementText)
      .filter(Boolean)
      .slice(0, 5);
    if (buttons.length) summary.push(`actions: ${buttons.join(" | ")}`);

    return summary.slice(0, 8);
  };

  // Design details for the agent (Orca's Design Mode): the styles that decide how it looks, a
  // short piece of its HTML, and, on a React dev build, the component that drew it.
  const STYLE_PROPS = ["display", "position", "width", "height", "margin", "padding", "gap", "color",
    "background-color", "font-family", "font-size", "font-weight", "line-height", "text-align",
    "border", "border-radius", "box-shadow", "opacity"];
  const EMPTY_STYLE = ["", "none", "normal", "auto", "0px", "rgba(0, 0, 0, 0)", "static", "1"];
  const stylesFor = (element) => {
    if (!element) return {};
    const computed = window.getComputedStyle(element);
    const styles = {};
    for (const prop of STYLE_PROPS) {
      const value = computed.getPropertyValue(prop).trim();
      if (!EMPTY_STYLE.includes(value) && !/^0px none/.test(value)) styles[prop] = value.slice(0, 120);
    }
    return styles;
  };
  const htmlFor = (element) => {
    if (!element) return "";
    const html = (element.outerHTML || "").replace(/\s+/g, " ").trim();
    return html.length > 600 ? html.slice(0, 600) + "…" : html;
  };
  const reactComponentFor = (element) => {
    try {
      const key = element && Object.keys(element).find((k) => k.startsWith("__reactFiber$"));
      for (let fiber = key ? element[key] : null, hops = 0; fiber && hops < 40; fiber = fiber.return, hops++) {
        const type = fiber.type;
        const name = type && typeof type !== "string" ? type.displayName || type.name : "";
        if (name && /^[A-Z]/.test(name)) return name;
      }
    } catch (_) {}
    return "";
  };

  const sanitizeAttachmentName = (value) => {
    const normalized = String(value || "browser-selection").trim().toLowerCase();
    return normalized
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 72) || "browser-selection";
  };

  const imageExtensionFor = (mimeType, src) => {
    if (mimeType === "image/png") return "png";
    if (mimeType === "image/webp") return "webp";
    if (mimeType === "image/gif") return "gif";
    if (mimeType === "image/svg+xml") return "svg";
    const pathExtension = String(src || "").split("?")[0].split(".").pop();
    return pathExtension && /^[a-z0-9]{2,5}$/i.test(pathExtension) ? pathExtension.toLowerCase() : "jpg";
  };

  const primaryImagesFor = (element) => {
    if (!element) return [];
    const images = Array.from(element.matches("img") ? [element] : element.querySelectorAll("img"));
    return images
      .filter((image) => {
        const rect = image.getBoundingClientRect();
        return rect.width >= 16 && rect.height >= 16;
      })
      .sort((left, right) => {
        const leftRect = left.getBoundingClientRect();
        const rightRect = right.getBoundingClientRect();
        return (rightRect.width * rightRect.height) - (leftRect.width * leftRect.height);
      })
      .slice(0, 1);
  };

  const readBlobAsDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error || new Error("Failed to read image blob."));
    reader.readAsDataURL(blob);
  });

  const visualAttachmentsFor = async (element) => {
    const attachments = [];
    for (const image of primaryImagesFor(element)) {
      const src = image.currentSrc || image.src || "";
      const alt = image.getAttribute("alt") || image.getAttribute("aria-label") || image.getAttribute("title") || "";
      if (!src) continue;
      try {
        let content = "";
        let mimeType = "image/*";
        if (src.startsWith("data:image/")) {
          content = src;
          mimeType = src.slice(5, src.indexOf(";")) || "image/*";
        } else if (/^https?:\/\//i.test(src)) {
          const response = await fetch(src, { mode: "cors", credentials: "omit", cache: "force-cache" });
          if (!response.ok) continue;
          const blob = await response.blob();
          if (!blob.type.startsWith("image/") || blob.size > 8 * 1024 * 1024) continue;
          mimeType = blob.type;
          content = await readBlobAsDataUrl(blob);
        }
        if (!content.startsWith("data:image/")) continue;
        const extension = imageExtensionFor(mimeType, src);
        const srcName = src.split("?")[0].split("/").pop() || "browser-selection";
        const name = `${sanitizeAttachmentName(alt || srcName)}.${extension}`;
        attachments.push({ name, content, mimeType, previewUrl: content });
      } catch (error) {
        console.warn("[CodeChat] Failed to capture browser annotation image.", error);
      }
    }
    return attachments;
  };

  const setBox = (node, rect) => {
    node.style.left = `${Math.max(0, rect.x)}px`;
    node.style.top = `${Math.max(0, rect.y)}px`;
    node.style.width = `${Math.max(0, rect.width)}px`;
    node.style.height = `${Math.max(0, rect.height)}px`;
  };

  const payloadForElement = (element, rect) => ({
    id: `browser-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    action: "selected",
    url: window.location.href,
    title: document.title || "",
    selector: selectorFor(element),
    label: labelFor(element),
    text: readElementText(element),
    status: "pending",
    createdAt: new Date().toISOString(),
    classes: element ? Array.from(element.classList || []).slice(0, 12) : [],
    summary: summarizeElement(element),
    computedStyles: stylesFor(element),
    outerHTML: htmlFor(element),
    reactComponent: reactComponentFor(element),
    boundingBox: {
      x: Math.round(rect.x + window.scrollX),
      y: Math.round(rect.y + window.scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
    },
  });

  const persistSelection = (payload) => {
    selectedLayer.replaceChildren();
    const box = document.createElement("div");
    box.dataset.lotusAnnotationSelected = "true";
    const viewportRect = {
      x: payload.boundingBox.x - window.scrollX,
      y: payload.boundingBox.y - window.scrollY,
      width: payload.boundingBox.width,
      height: payload.boundingBox.height,
    };
    setBox(box, viewportRect);
    const selectionLabel = document.createElement("div");
    selectionLabel.dataset.lotusAnnotationLabel = "true";
    selectionLabel.textContent = payload.label || "Browser selection";
    selectionLabel.style.left = `${Math.max(0, viewportRect.x)}px`;
    selectionLabel.style.top = `${Math.max(18, viewportRect.y)}px`;
    selectedLayer.append(box, selectionLabel);
  };

  const placeComposer = (payload) => {
    const viewportRect = {
      x: payload.boundingBox.x - window.scrollX,
      y: payload.boundingBox.y - window.scrollY,
      width: payload.boundingBox.width,
      height: payload.boundingBox.height,
    };
    const preferredLeft = viewportRect.x;
    const preferredTop = viewportRect.y + viewportRect.height + 12;
    const maxLeft = Math.max(16, window.innerWidth - 436);
    const maxTop = Math.max(16, window.innerHeight - 128);
    composer.style.left = `${Math.min(Math.max(16, preferredLeft), maxLeft)}px`;
    composer.style.top = `${Math.min(Math.max(16, preferredTop), maxTop)}px`;
  };

  const stageSelection = (payload, element) => {
    pendingPayload = payload;
    pendingElement = element || null;
    persistSelection(payload);
    composerTag.textContent = payload.selector || payload.label || "Browser selection";
    composerInput.value = "";
    composer.hidden = false;
    placeComposer(payload);
    requestAnimationFrame(() => composerInput.focus());
  };

  const send = (payload) => {
    const emitViaNavigation = (payload) => {
      const encodedPayload = encodeURIComponent(JSON.stringify(payload));
      window.location.href = `lotus-browser-annotation://selected?payload=${encodedPayload}`;
    };
    const navigationPayload = payload.visualAttachments?.length
      ? { ...payload, visualAttachments: payload.visualAttachments.map((attachment) => ({
        name: attachment.name,
        mimeType: attachment.mimeType,
      })) }
      : payload;
    const invoke = window.__TAURI_INTERNALS__?.invoke;
    emitViaNavigation(navigationPayload);
    if (typeof invoke !== "function") {
      console.warn("[CodeChat] Browser annotation bridge is unavailable.");
      return;
    }
    invoke("emit_canvas_browser_annotation", {
      terminalId: __TERMINAL_ID__,
      payload: JSON.stringify(payload),
    }).catch((error) => {
      console.warn("[CodeChat] Failed to emit browser annotation.", error);
    });
  };

  const submitPendingSelection = () => {
    if (!pendingPayload) return;
    const element = pendingElement;
    // boundingBox/viewport were staged when the element was first selected — the user may have
    // spent seconds typing their message, during which the page can scroll or reflow (e.g. a
    // dynamically-loading grid). Re-measure the LIVE element now so a pixel-precise crop (the
    // native screenshot) targets where the element actually is, not where it was at selection
    // time. A detached/zero-size element (removed from the DOM meanwhile) falls back to the
    // staged rect rather than submitting a degenerate box.
    const freshRect = element ? element.getBoundingClientRect() : null;
    const freshMeasurement = freshRect && freshRect.width > 0 && freshRect.height > 0
      ? {
          boundingBox: {
            x: Math.round(freshRect.x + window.scrollX),
            y: Math.round(freshRect.y + window.scrollY),
            width: Math.round(freshRect.width),
            height: Math.round(freshRect.height),
          },
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
            scrollX: window.scrollX,
            scrollY: window.scrollY,
          },
        }
      : {};
    const payload = {
      ...pendingPayload,
      ...freshMeasurement,
      message: composerInput.value.trim(),
    };
    composer.hidden = true;
    // The annotation screenshot is captured shortly after this submit (via the main app,
    // several async hops later). Clear the selection box + element label AND the hint
    // toolbar now so that native capture shows the pure page pixels — not the overlay's
    // own blue ring / "img" badge / hint bar. Re-entering annotation mode re-evals this
    // script, which destroys and recreates the overlay, so no restore is needed.
    selectedLayer.replaceChildren(); // clear selection chrome before screenshot capture
    toolbar.style.display = "none"; // hide hint before screenshot capture
    pendingPayload = null;
    pendingElement = null;
    send(payload);
    visualAttachmentsFor(element).then((visualAttachments) => {
      if (visualAttachments.length) {
        send({ ...payload, visualAttachments });
      }
    }).catch((error) => {
      console.warn("[CodeChat] Failed to capture browser annotation image.", error);
    });
  };

  composer.addEventListener("mousedown", (event) => {
    event.stopPropagation();
  }, true);
  composer.addEventListener("mouseup", (event) => {
    event.stopPropagation();
  }, true);
  composerSubmit.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    submitPendingSelection();
  });
  composerInput.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (isAnnotationSubmitKey(event)) {
      event.preventDefault();
      submitPendingSelection();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      pendingPayload = null;
      composer.hidden = true;
      selectedLayer.replaceChildren();
    }
  });

  function onMouseMove(event) {
    if (isComposerTarget(event.target)) return;
    const element = elementAt(event.clientX, event.clientY);
    lastElement = element;
    if (!dragging && element) {
      const rect = element.getBoundingClientRect();
      setBox(hoverBox, rect);
      label.textContent = labelFor(element);
      label.style.left = `${Math.max(0, rect.left)}px`;
      label.style.top = `${Math.max(18, rect.top)}px`;
    }
    if (dragging && start) {
      const x = Math.min(start.x, event.clientX);
      const y = Math.min(start.y, event.clientY);
      const width = Math.abs(event.clientX - start.x);
      const height = Math.abs(event.clientY - start.y);
      setBox(draft, { x, y, width, height });
      draft.hidden = false;
    }
  }

  function onMouseDown(event) {
    if (event.button !== 0) return;
    if (isComposerTarget(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    start = { x: event.clientX, y: event.clientY };
    dragging = true;
    draft.hidden = true;
  }

  function onMouseUp(event) {
    if (isComposerTarget(event.target)) return;
    if (!dragging || !start) return;
    event.preventDefault();
    event.stopPropagation();
    const width = Math.abs(event.clientX - start.x);
    const height = Math.abs(event.clientY - start.y);
    dragging = false;
    draft.hidden = true;

    if (width >= 8 && height >= 8) {
      const rect = {
        x: Math.min(start.x, event.clientX),
        y: Math.min(start.y, event.clientY),
        width,
        height,
      };
      const element = bestElementForRect(rect, event.clientX, event.clientY);
      stageSelection(payloadForElement(element, rect), element);
      return;
    }

    const element = elementAt(event.clientX, event.clientY) || lastElement;
    if (!element) return;
    stageSelection(payloadForElement(element, element.getBoundingClientRect()), element);
  }

  function onMouseLeave() {
    hoverBox.style.width = "0";
    hoverBox.style.height = "0";
    label.textContent = "";
  }

  function onKeyDown(event) {
    if (pendingPayload && !composer.hidden && isAnnotationSubmitKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      submitPendingSelection();
      return;
    }
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    start = null;
    dragging = false;
    draft.hidden = true;
    pendingPayload = null;
    composer.hidden = true;
    selectedLayer.replaceChildren();
  }

  document.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("mousemove", onMouseMove, true);
  root.addEventListener("mousedown", onMouseDown, true);
  root.addEventListener("mouseup", onMouseUp, true);
  root.addEventListener("mouseleave", onMouseLeave, true);
  window.__lotusBrowserAnnotationOverlay = { destroy };
})();
