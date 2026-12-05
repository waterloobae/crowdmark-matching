function findSearchField() {
  const fields = [...document.querySelectorAll("input, textarea, [role='textbox'], [contenteditable='true']")];
  const pattern = /search\s+for\s+a\s+student|student\s+search|search.*student/i;

  return fields.find((field) => {
    const labelledBy = (field.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.innerText || "")
      .join(" ");
    const labelText = field.labels
      ? [...field.labels].map((label) => label.innerText || "").join(" ")
      : "";
    const description = [
      field.getAttribute("placeholder"),
      field.getAttribute("aria-label"),
      field.getAttribute("title"),
      field.getAttribute("name"),
      labelledBy,
      labelText,
      field.parentElement?.innerText
    ].filter(Boolean).join(" ");
    const style = window.getComputedStyle(field);
    const visible = style.display !== "none"
      && style.visibility !== "hidden"
      && field.getClientRects().length > 0;
    return visible && pattern.test(description);
  });
}

function setFieldValue(field, value) {
  field.focus();
  if (field.isContentEditable) {
    field.textContent = value;
  } else {
    const prototype = field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (!setter) {
      throw new Error("The student search field cannot be edited.");
    }
    setter.call(field, value);
  }
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

browser.runtime.onMessage.addListener((message) => {
  if (message.type === "get-booklet-image") {
    const images = [...document.querySelectorAll('img[alt*="Booklet"][src]')]
      .filter((image) => image.complete && image.naturalWidth > 0);
    const image = images.find((candidate) => /cover page/i.test(candidate.alt)) || images[0];

    if (!image) {
      return Promise.resolve({
        ok: false,
        error: "No loaded booklet cover image was found on this Crowdmark page."
      });
    }

    const imageUrl = new URL(image.currentSrc);
    if (imageUrl.protocol !== "https:" || imageUrl.hostname !== "assets.crowdmark.com") {
      return Promise.resolve({
        ok: false,
        error: "The booklet image is hosted at an unexpected address."
      });
    }

    return Promise.resolve({
      ok: true,
      imageUrl: imageUrl.href,
      width: image.naturalWidth,
      height: image.naturalHeight
    });
  }

  if (message.type === "search-student") {
    const field = findSearchField();
    if (!field) {
      return Promise.resolve({
        ok: false,
        error: "Could not find the 'Search for a student' text box."
      });
    }
    try {
      setFieldValue(field, message.participantId);
      return Promise.resolve({ ok: true });
    } catch (error) {
      return Promise.resolve({ ok: false, error: error.message });
    }
  }

  return undefined;
});