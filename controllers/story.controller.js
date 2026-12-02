const Story = require("../models/Story");
const IngredientList = require("../models/IngredientList");
const mongoose = require("mongoose");
const cloud = require("../config/cloud");
const cloudinary = require("cloudinary").v2;
const slugify = require("../lib/util/slugify");

const fail = (res, status, text) =>
  res.status(status).json({ message: text, error: text });

const readingTime = (md) =>
  Math.max(1, Math.ceil(md.trim().split(/\s+/).length / 200));

const parseTags = (raw) => {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(",");
  return [...new Set(arr.map((t) => t.trim().toLowerCase()).filter(Boolean))];
};

const uploadImages = async (files, title) => {
  const uploaded = await Promise.all(
    (files || []).map(async (file) => {
      const result = await cloud(file.buffer);
      if (!result?.secure_url) throw new Error("Image upload failed");
      return { url: result.secure_url, publicId: result.public_id, alt: title };
    }),
  );
  return uploaded;
};

const removeImages = async (images = []) => {
  await Promise.all(
    images.filter((image) => image?.publicId).map((image) =>
      cloudinary.uploader.destroy(image.publicId).catch(() => {}),
    ),
  );
};

async function activeIngredientListId(rawId) {
  if (!rawId) return { id: null };
  if (!mongoose.isValidObjectId(rawId)) return { error: "Choose a valid ingredient list" };
  const list = await IngredientList.findOne({ _id: rawId, is_active: true }).select("_id");
  return list ? { id: list._id } : { error: "The selected ingredient list is unavailable" };
}

async function uniqueSlug(base, excludeId) {
  const root = base || "story";
  let slug = root;
  let n = 1;
  while (
    await Story.exists({ slug, ...(excludeId && { _id: { $ne: excludeId } }) })
  ) {
    n += 1;
    slug = `${root}-${n}`;
  }
  return slug;
}

// ---------- ADMIN ----------

async function createStory(req, res) {
  try {
    const {
      title,
      excerpt,
      content,
      tags,
      status,
      metaTitle,
      metaDescription,
      authorName,
      ingredientListId,
    } = req.body;
    if (!title?.trim() || !excerpt?.trim() || !content?.trim()) {
      return fail(res, 400, "Title, excerpt and content are required");
    }
    const ingredientList = await activeIngredientListId(ingredientListId);
    if (ingredientList.error) return fail(res, 400, ingredientList.error);

    const images = await uploadImages(req.files, title.trim());

    const published = status === "published";
    const story = await Story.create({
      title: title.trim(),
      slug: await uniqueSlug(slugify(title)),
      excerpt: excerpt.trim(),
      content,
      tags: parseTags(tags),
      images,
      coverImage: images[0],
      ingredientListId: ingredientList.id,
      metaTitle,
      metaDescription,
      authorName: authorName || undefined,
      status: published ? "published" : "draft",
      publishedAt: published ? new Date() : null,
      readingTime: readingTime(content),
      createdBy: req.userId,
    });

    res.status(201).json({ story });
  } catch (err) {
    console.error("createStory:", err);
    fail(res, 500, "Could not create story");
  }
}

async function updateStory(req, res) {
  try {
    const story = await Story.findById(req.params.id);
    if (!story) return fail(res, 404, "Story not found");

    const b = req.body;
    // NOTE: the slug is never changed on edit, so published URLs stay stable (good for SEO).
    ["title", "excerpt", "metaTitle", "metaDescription", "authorName"].forEach(
      (f) => {
        if (b[f] !== undefined) story[f] = b[f];
      },
    );
    if (b.content !== undefined) {
      story.content = b.content;
      story.readingTime = readingTime(b.content);
    }
    if (b.tags !== undefined) story.tags = parseTags(b.tags);
    if (b.ingredientListId !== undefined) {
      if (b.ingredientListId && String(b.ingredientListId) === String(story.ingredientListId)) {
        // Keep an existing association if its list was later deactivated.
      } else {
        const ingredientList = await activeIngredientListId(b.ingredientListId);
        if (ingredientList.error) return fail(res, 400, ingredientList.error);
        story.ingredientListId = ingredientList.id;
      }
    }

    if (b.status && ["draft", "published"].includes(b.status)) {
      story.status = b.status;
      if (b.status === "published" && !story.publishedAt)
        story.publishedAt = new Date();
    }

    if (req.files?.length) {
      const previous = story.images?.length ? story.images : (story.coverImage?.url ? [story.coverImage] : []);
      const images = await uploadImages(req.files, story.title);
      await removeImages(previous);
      story.images = images;
      story.coverImage = images[0];
    } else if (b.removeImages === "true") {
      const previous = story.images?.length ? story.images : (story.coverImage?.url ? [story.coverImage] : []);
      await removeImages(previous);
      story.images = [];
      story.coverImage = undefined;
    }

    await story.save();
    res.json({ story });
  } catch (err) {
    console.error("updateStory:", err);
    fail(res, 500, "Could not update story");
  }
}

async function deleteStory(req, res) {
  try {
    const story = await Story.findByIdAndDelete(req.params.id);
    if (!story) return fail(res, 404, "Story not found");
    await removeImages(story.images?.length ? story.images : [story.coverImage]);
    res.json({ message: "Story deleted" });
  } catch (err) {
    console.error("deleteStory:", err);
    fail(res, 500, "Could not delete story");
  }
}

// All stories including drafts, for the admin dashboard
async function adminListStories(req, res) {
  try {
    const stories = await Story.find()
      .select("-content")
      .sort({ updatedAt: -1 })
      .lean();
    res.json({ stories });
  } catch (err) {
    fail(res, 500, "Could not load stories");
  }
}

async function adminGetStory(req, res) {
  try {
    const story = await Story.findById(req.params.id).lean();
    if (!story) return fail(res, 404, "Story not found");
    res.json({ story });
  } catch (err) {
    fail(res, 400, "Invalid story id");
  }
}

// ---------- PUBLIC ----------

async function getStories(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 9));
    const filter = { status: "published" };
    if (req.query.tag) filter.tags = String(req.query.tag).toLowerCase();

    const [stories, total] = await Promise.all([
      Story.find(filter)
        .select("-content")
        .sort({ publishedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Story.countDocuments(filter),
    ]);

    res.set("Cache-Control", "public, max-age=300");
    res.json({ stories, page, pages: Math.ceil(total / limit), total });
  } catch (err) {
    fail(res, 500, "Could not load stories");
  }
}

async function getStoryBySlug(req, res) {
  try {
    const story = await Story.findOne({
      slug: req.params.slug,
      status: "published",
    })
      .populate({
        path: "ingredientListId",
        match: { is_active: true },
        populate: {
          path: "items.product_id",
          select: "product_name product_price product_image out_of_stock is_disabled product_total",
        },
      })
      .lean();
    if (!story) return fail(res, 404, "Story not found");
    res.set("Cache-Control", "public, max-age=300");
    res.json({ story });
  } catch (err) {
    fail(res, 500, "Could not load story");
  }
}

module.exports = {
  createStory,
  updateStory,
  deleteStory,
  adminListStories,
  adminGetStory,
  getStories,
  getStoryBySlug,
};
