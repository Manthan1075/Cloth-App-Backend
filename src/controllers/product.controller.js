import mongoose from "mongoose";
import { Product } from "../models/product.model.js";
import { Category } from "../models/category.model.js";
import { ProductVariant } from "../models/productVariant.model.js";
import {
  uploadImage,
  deleteImage,
  getCloudinaryPublicIdFromUrl,
} from "../utils/imageUpload.js";
import { Review } from "../models/review.model.js";

const sendServerError = (res, error, label) => {
  console.error(`${label}:`, error);

  return res.status(500).json({
    success: false,
    message:
      "Something went wrong on our side. Please try again later.",
  });
};

const isValidObjectId = (id) =>
  mongoose.Types.ObjectId.isValid(id);

const escapeRegex = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const generateSlug = (value) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");

const normalizeQueryValues = (value) =>
  (Array.isArray(value) ? value : [value])
    .filter((item) => item !== undefined && item !== null)
    .flatMap((item) => String(item).split(","))
    .map((item) => item.trim())
    .filter(Boolean);

const exactRegexes = (values) =>
  values.map((value) => new RegExp(`^${escapeRegex(value)}$`, "i"));

const buildProductFilter = async ({ search, category, material, gender, isAvailable }) => {
  const conditions = [];
  const searchTerm = String(search || "").trim().slice(0, 100);

  if (searchTerm) {
    const regex = new RegExp(escapeRegex(searchTerm), "i");
    const [categoryIds, colorProductIds] = await Promise.all([
      Category.find({
        isActive: true,
        $or: [{ name: regex }, { slug: regex }],
      }).distinct("_id"),
      ProductVariant.find({ isActive: true, color: regex }).distinct("product"),
    ]);

    const searchConditions = [
      { name: regex },
      { description: regex },
      { fabric: regex },
    ];
    if (categoryIds.length) searchConditions.push({ category: { $in: categoryIds } });
    if (colorProductIds.length) searchConditions.push({ _id: { $in: colorProductIds } });
    conditions.push({ $or: searchConditions });
  }

  const categoryValues = normalizeQueryValues(category);
  if (categoryValues.length) {
    const categoryIds = categoryValues
      .filter(isValidObjectId)
      .map((value) => new mongoose.Types.ObjectId(value));
    const categoryNames = categoryValues.filter((value) => !isValidObjectId(value));

    if (categoryNames.length) {
      const nameRegexes = exactRegexes(categoryNames);
      const resolvedIds = await Category.find({
        isActive: true,
        $or: [
          { name: { $in: nameRegexes } },
          { slug: { $in: nameRegexes } },
        ],
      }).distinct("_id");
      categoryIds.push(...resolvedIds);
    }

    const uniqueCategoryIds = [...new Map(categoryIds.map((id) => [String(id), id])).values()];
    conditions.push({ category: { $in: uniqueCategoryIds } });
  }

  const materials = normalizeQueryValues(material);
  if (materials.length) {
    conditions.push({ fabric: { $in: exactRegexes(materials) } });
  }

  const genders = normalizeQueryValues(gender).map((value) => value.toLowerCase());
  if (genders.length) {
    conditions.push({ genders: { $in: genders } });
  }

  if (isAvailable === "true" || isAvailable === "false") {
    conditions.push({ isAvailable: isAvailable === "true" });
  }

  if (!conditions.length) return {};
  return conditions.length === 1 ? conditions[0] : { $and: conditions };
};

export const createProduct = async (req, res) => {
  try {
    const {
      name,
      category,
      genders,
      fabric,
      description,
    } = req.body;

    if (!name?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Product name is required.",
      });
    }

    if (!category) {
      return res.status(400).json({
        success: false,
        message: "Category is required.",
      });
    }

    if (!isValidObjectId(category)) {
      return res.status(400).json({
        success: false,
        message: "Invalid category id.",
      });
    }

    const categoryExists =
      await Category.findById(category);

    if (!categoryExists) {
      return res.status(404).json({
        success: false,
        message: "Category not found.",
      });
    }

    const slug = generateSlug(name);

    const existingProduct =
      await Product.findOne({
        slug,
      });

    if (existingProduct) {
      return res.status(409).json({
        success: false,
        message:
          "Product already exists with the same name.",
      });
    }

    const uploadedImages = [];

    if (req.files?.length) {
      const uploadResults =
        await Promise.all(
          req.files.map((file) =>
            uploadImage(file, "products")
          )
        );

      uploadedImages.push({
        color: "default",
        urls: uploadResults.map(
          (item) => item.url
        ),
      });
    }

    const product =
      await Product.create({
        name: name.trim(),
        slug,
        category,
        genders,
        fabric,
        description,
        images: uploadedImages,
      });

    return res.status(201).json({
      success: true,
      message:
        "Product created successfully.",
      product,
    });
  } catch (error) {
    return sendServerError(
      res,
      error,
      "Create Product Error"
    );
  }
};

const parsePrice = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const price = Number(value);
  return Number.isFinite(price) ? price : NaN;
};

const buildVariantFilter = ({ color, minPrice, maxPrice }) => {
  const filter = { isActive: true };
  const colors = normalizeQueryValues(color);
  if (colors.length) filter.color = { $in: exactRegexes(colors) };

  const price = {};
  if (minPrice !== null) price.$gte = minPrice;
  if (maxPrice !== null) price.$lte = maxPrice;
  if (Object.keys(price).length) filter.sellingPrice = price;

  return filter;
};

export const getProductFilterOptions = async (req, res) => {
  try {
    const productFilter = await buildProductFilter({ search: req.query.search });
    const productIds = await Product.distinct("_id", productFilter);

    const [categories, materials, variantOptions] = await Promise.all([
      Product.aggregate([
        { $match: productFilter },
        { $group: { _id: "$category", count: { $sum: 1 } } },
        {
          $lookup: {
            from: Category.collection.name,
            localField: "_id",
            foreignField: "_id",
            as: "category",
          },
        },
        { $unwind: "$category" },
        { $match: { "category.isActive": true } },
        {
          $project: {
            _id: "$category._id",
            name: "$category.name",
            slug: "$category.slug",
            count: 1,
          },
        },
        { $sort: { name: 1 } },
      ]),
      Product.aggregate([
        { $match: productFilter },
        { $match: { fabric: { $type: "string", $ne: "" } } },
        { $group: { _id: "$fabric" } },
        { $sort: { _id: 1 } },
      ]),
      ProductVariant.aggregate([
        { $match: { product: { $in: productIds }, isActive: true } },
        {
          $group: {
            _id: null,
            minPrice: { $min: "$sellingPrice" },
            maxPrice: { $max: "$sellingPrice" },
            colors: { $addToSet: "$color" },
          },
        },
      ]),
    ]);

    const options = variantOptions[0] || {};
    const colors = [...new Set((options.colors || []).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));

    return res.status(200).json({
      success: true,
      filters: {
        categories,
        materials: materials.map(({ _id }) => _id),
        colors,
        priceRange: {
          min: options.minPrice ?? 0,
          max: options.maxPrice ?? 0,
        },
      },
    });
  } catch (error) {
    return sendServerError(res, error, "Get Product Filter Options Error");
  }
};

export const getProducts = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      sort = "newest",
    } = req.query;
    const minPrice = parsePrice(req.query.minPrice);
    const maxPrice = parsePrice(req.query.maxPrice);

    if (Number.isNaN(minPrice) || Number.isNaN(maxPrice) || minPrice < 0 || maxPrice < 0) {
      return res.status(400).json({ success: false, message: "Price filters must be valid non-negative numbers." });
    }
    if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
      return res.status(400).json({ success: false, message: "Minimum price cannot exceed maximum price." });
    }

    const pageNumber = Math.max(Number(page) || 1, 1);
    const limitNumber = Math.min(Math.max(Number(limit) || 10, 1), 100);
    const skip = (pageNumber - 1) * limitNumber;
    const productFilter = await buildProductFilter(req.query);
    const variantFilter = buildVariantFilter({
      color: req.query.color,
      minPrice,
      maxPrice,
    });
    const hasVariantFilters =
      normalizeQueryValues(req.query.color).length > 0
      || minPrice !== null
      || maxPrice !== null
      || sort === "price_asc"
      || sort === "price_desc";

    let sortOption = { createdAt: -1, _id: -1 };
    let variantPreviewSort = { createdAt: 1 };
    if (sort === "oldest") sortOption = { createdAt: 1, _id: 1 };
    if (sort === "name-asc") sortOption = { name: 1, _id: 1 };
    if (sort === "name-desc") sortOption = { name: -1, _id: -1 };
    if (sort === "price_asc") {
      sortOption = { minSellingPrice: 1, createdAt: -1, _id: -1 };
      variantPreviewSort = { sellingPrice: 1, createdAt: 1 };
    }
    if (sort === "price_desc") {
      sortOption = { maxSellingPrice: -1, createdAt: -1, _id: -1 };
      variantPreviewSort = { sellingPrice: -1, createdAt: 1 };
    }

    const [result] = await Product.aggregate([
      { $match: productFilter },
      {
        $lookup: {
          from: ProductVariant.collection.name,
          let: { productId: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$product", "$$productId"] } } },
            { $match: variantFilter },
            { $sort: variantPreviewSort },
          ],
          as: "matchedVariants",
        },
      },
      ...(hasVariantFilters ? [{ $match: { "matchedVariants.0": { $exists: true } } }] : []),
      {
        $addFields: {
          minSellingPrice: { $min: "$matchedVariants.sellingPrice" },
          maxSellingPrice: { $max: "$matchedVariants.sellingPrice" },
        },
      },
      {
        $lookup: {
          from: Category.collection.name,
          localField: "category",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      {
        $facet: {
          metadata: [{ $count: "totalProducts" }],
          products: [
            { $sort: sortOption },
            { $skip: skip },
            { $limit: limitNumber },
          ],
        },
      },
    ]);

    const totalProducts = result?.metadata?.[0]?.totalProducts || 0;
    const products = (result?.products || []).map((product) => {
      const { matchedVariants = [], minSellingPrice, maxSellingPrice, ...productData } = product;
      const variant = matchedVariants[0];
      return {
        ...productData,
        coverImage: variant?.coverImage || null,
        sellingPrice: variant?.sellingPrice ?? minSellingPrice ?? null,
        mrp: variant?.mrp ?? null,
        images: variant?.images || [],
        variants: variant ? [variant] : [],
      };
    });

    return res.status(200).json({
      success: true,
      products,
      totalProducts,
      currentPage: pageNumber,
      totalPages: Math.ceil(totalProducts / limitNumber) || 1,
    });
  } catch (error) {
    return sendServerError(res, error, "Get Products Error");
  }
};


export const getProductById = async (
  req,
  res
) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid product id.",
      });
    }

    const product =
      await Product.findById(id)
        .populate(
          "category",
          "name slug"
        );

    if (!product) {
      return res.status(404).json({
        success: false,
        message:
          "Product not found.",
      });
    }

    const reviews = await Review.find({ product: product._id }).sort({ createdAt: -1 });

    const variants =
      await ProductVariant.find({
        product: product._id,
      });

    return res.status(200).json({
      success: true,
      product,
      variants,
      reviews
    });
  } catch (error) {
    return sendServerError(
      res,
      error,
      "Get Product By Id Error"
    );
  }
};

export const updateProduct = async (
  req,
  res
) => {
  try {
    const { id } = req.params;
    const {
      name,
      category,
      genders,
      fabric,
      description,
    } = req.body;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid product id.",
      });
    }

    const product =
      await Product.findById(id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message:
          "Product not found.",
      });
    }

    if (name?.trim()) {
      product.name =
        name.trim();

      product.slug =
        generateSlug(name);
    }

    if (category) {
      product.category =
        category;
    }

    if (genders)
      product.genders =
        genders;

    if (fabric !== undefined)
      product.fabric =
        fabric;

    if (
      description !== undefined
    )
      product.description =
        description;

    await product.save();

    return res.status(200).json({
      success: true,
      message:
        "Product updated successfully.",
      product,
    });
  } catch (error) {
    return sendServerError(
      res,
      error,
      "Update Product Error"
    );
  }
};

export const deleteProduct = async (
  req,
  res
) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid product id.",
      });
    }

    const product =
      await Product.findById(id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message:
          "Product not found.",
      });
    }

    const variants = await ProductVariant.find({
      product: product._id,
    });

    const imageDeletionPromises = [];

    for (const variant of variants) {
      if (variant.coverImage) {
        const publicId =
          getCloudinaryPublicIdFromUrl(
            variant.coverImage
          );
        if (publicId) {
          imageDeletionPromises.push(
            deleteImage(publicId).catch(
              console.error
            )
          );
        }
      }

      if (
        variant.images &&
        variant.images.length > 0
      ) {
        for (const imgUrl of variant.images) {
          const publicId =
            getCloudinaryPublicIdFromUrl(
              imgUrl
            );
          if (publicId) {
            imageDeletionPromises.push(
              deleteImage(publicId).catch(
                console.error
              )
            );
          }
        }
      }
    }

    if (imageDeletionPromises.length > 0) {
      await Promise.all(
        imageDeletionPromises
      );
    }

    await ProductVariant.deleteMany({
      product: product._id,
    });

    await Product.findByIdAndDelete(
      product._id
    );

    return res.status(200).json({
      success: true,
      message:
        "Product deleted successfully.",
    });
  } catch (error) {
    return sendServerError(
      res,
      error,
      "Delete Product Error"
    );
  }
};

export const toggleProductStatus = async (req, res) => {
  try {
    const { id } =
      req.params;

    if (
      !isValidObjectId(id)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid product id.",
      });
    }

    const product =
      await Product.findById(id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message:
          "Product not found.",
      });
    }

    product.isAvailable =
      !product.isAvailable;

    await product.save();

    return res.status(200).json({
      success: true,
      message:
        "Product status updated successfully.",
      product,
    });
  } catch (error) {
    return sendServerError(
      res,
      error,
      "Toggle Product Status Error"
    );
  }
};
