const Customer = require("../models/Customer");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const otpGenerator = require("otp-generator");
const Forget = require("../models/Forget");
const { sendEmail } = require("../lib/util/sendEmail");
const { authMiddleware } = require("../middleware/authMiddleware");
const Notification = require("../models/Notification");
const { emitAdminNotification } = require("../lib/util/adminNotifications");
const {
  notifyAdminAction,
  notifyUser,
} = require("../lib/util/deliverNotification");
const {
  sendWelcomeEmail,
  notifyAdminOnboarded,
} = require("../lib/util/onboarding");
const TempUser = require("../models/tempUser");
const BlacklistedToken = require("../models/BlacklistedToken");
const passport = require("../config/passport");
const crypto = require("crypto");
const {
  normalizePhone,
  phoneVariants,
  looksLikeEmail,
} = require("../lib/util/phone");
const {
  generateUniqueCode,
  findReferrerByCode,
  attachReferral,
} = require("../lib/referral");
const { REFERRER_ROLES } = require("../constant/referralRules");
const {
  ACCESS_COOKIE_NAME,
  ACCESS_TOKEN_TTL_MS,
  ACCESS_TOKEN_TTL_JWT,
  AUTH_HEADER_PREFIX,
} = require("../constant/authConstants");

const cookieOptions = () => ({
  httpOnly: true,
  secure: true /*process.env.NODE_ENV === "production"*/,
  sameSite: "none",
  maxAge: ACCESS_TOKEN_TTL_MS,
  path: "/",
});

const resolvePlatform = (req) => {
  const p =
    req.body?.platform ||
    req.query?.platform ||
    req.headers["x-client-platform"];
  return p === "mobile" ? "mobile" : "web";
};

const signToken = ({ userId, role }) =>
  jwt.sign({ userId, role }, process.env.JWT_SECRET, {
    expiresIn: ACCESS_TOKEN_TTL_JWT,
  });

const issueAuth = async (req, res, { userId, role }) => {
  const platform = resolvePlatform(req);
  const token = signToken({ userId, role });

  if (platform === "mobile") {
    clearTokenCookie(res);
    return { platform, token };
  }

  res.cookie(ACCESS_COOKIE_NAME, token, cookieOptions());
  return { platform, token: undefined };
};

const clearTokenCookie = (res) => {
  res.clearCookie(ACCESS_COOKIE_NAME, {
    ...cookieOptions(),
    maxAge: undefined,
  });
};

// const getRequestToken = (req) => {
//   if (req.cookies?.[ACCESS_COOKIE_NAME]) return req.cookies[ACCESS_COOKIE_NAME];
//   const authHeader = req.headers["authorization"];
//   if (authHeader && authHeader.startsWith(AUTH_HEADER_PREFIX)) {
//     return authHeader.slice(AUTH_HEADER_PREFIX.length);
//   }
//   return null;
// };


const getRequestToken = (req) => {
  // Authorization header first (see authMiddleware), then the cookie.
  const authHeader = req.headers["authorization"];
  if (authHeader && authHeader.startsWith(AUTH_HEADER_PREFIX)) {
    return authHeader.slice(AUTH_HEADER_PREFIX.length);
  }
  return req.cookies?.[ACCESS_COOKIE_NAME] || null;
};

const killSession = async (req, res) => {
  const token = getRequestToken(req);

  if (token) {
    await BlacklistedToken.create({ token });
  }
  clearTokenCookie(res);
  return token;
};

const KNOWN_ROLES = [2001, 5000, 6000, 7000];

const checkAdminSignup = async (adminCode) => {
  const expected = (process.env.ADMIN_SIGNUP_CODE || "").trim();

  if (expected) {
    const given = Buffer.from(String(adminCode || "").trim());
    const wanted = Buffer.from(expected);
    const ok =
      given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
    return ok
      ? { ok: true }
      : { ok: false, status: 403, message: "Invalid admin access code." };
  }

  const adminExists = await Customer.exists({ role: 5000 });
  if (adminExists) {
    return {
      ok: false,
      status: 403,
      message:
        "Admin sign-up is closed. Ask an existing admin for the admin access code.",
    };
  }
  return { ok: true };
};

module.exports.createAccount = async (io, req, res, next) => {
  try {
    const {
      first_name,
      last_name,
      phone_number,
      email: rawEmail,
      password,
      role: requestedRole,
      availability,
      admin_code,
      referral_code,
    } = req.body;

    if (!first_name || !last_name || !rawEmail || !password) {
      return res.status(400).send({ message: "Credentials are required!" });
    }

    // Accept the role as a number or numeric string; default to customer.
    const role =
      requestedRole === undefined ||
      requestedRole === null ||
      requestedRole === ""
        ? 2001
        : Number(requestedRole);
    if (!KNOWN_ROLES.includes(role)) {
      return res.status(400).send({ message: "Invalid account type." });
    }
    if (role === 5000) {
      const adminCheck = await checkAdminSignup(admin_code);
      if (!adminCheck.ok) {
        return res
          .status(adminCheck.status)
          .send({ message: adminCheck.message });
      }
    }

    // Optional field: validate only if provided
    if (availability !== undefined && typeof availability !== "boolean") {
      return res
        .status(400)
        .send({ message: "Availability must be true or false" });
    }

    // Emails are stored lowercase; compare the same way so "Admin@x.com"
    // can't slip past the duplicate check or break OTP lookup later.
    const email = String(rawEmail).trim().toLowerCase();

    const check = await Customer.findOne({ email });
    if (check) {
      return res
        .status(401)
        .send({ message: "Account with this email already exists" });
    }

    // Phone number: required (and unique) for shoppers and market reps, since
    // it is used to sign in and to receive referral rewards. Staff accounts may
    // omit it; if they give one we still store it but don't enforce uniqueness
    // unless it is a valid number.
    const phone = normalizePhone(phone_number);
    const phoneRequired = REFERRER_ROLES.includes(role);
    if (phoneRequired && !phone_number) {
      return res.status(400).send({ message: "Phone number is required" });
    }
    if (phone_number && !phone.ok && phoneRequired) {
      return res
        .status(400)
        .send({ message: "Enter a valid phone number, e.g. 08031234567" });
    }
    if (phone.ok) {
      const phoneTaken = await Customer.exists({
        phone_normalized: phone.value,
      });
      if (phoneTaken) {
        return res
          .status(409)
          .send({
            message: "An account with this phone number already exists",
          });
      }
    }

    // Referral code (optional). Reject a bad code now so the person can fix it.
    let cleanedReferralCode;
    if (referral_code && String(referral_code).trim() && phoneRequired) {
      const referrer = await findReferrerByCode(referral_code);
      if (!referrer) {
        return res
          .status(400)
          .send({ message: "That referral code isn't valid" });
      }
      cleanedReferralCode = String(referral_code).trim().toUpperCase();
    }

    const otp = otpGenerator.generate(6, {
      upperCaseAlphabets: false,
      lowerCaseAlphabets: false,
      specialChars: false,
    });

    const hashPassword = await bcrypt.hash(password, 13);

    const tempUserData = {
      first_name,
      last_name,
      phone_number: phone.ok ? phone.value : phone_number,
      phone_normalized: phone.ok ? phone.value : undefined,
      referral_code: cleanedReferralCode,
      email,
      password: hashPassword,
      role,
      otp,
      otpExpires: new Date(Date.now() + 10 * 60 * 1000),
    };

    // NOTE: TempUser needs an optional `availability` Boolean field for this
    // to be carried through verification. Without it, Mongoose strict mode
    // drops it and the Customer default (true) applies.
    if (availability !== undefined) tempUserData.availability = availability;

    await TempUser.deleteOne({ email });
    await TempUser.create(tempUserData);

    const subject = "Verify Your Email - Nushopa";
    const emailFileName = "otpVerificationTemp";
    const dataDetails = {
      first_name,
      last_name,
      email,
      otp,
    };
    const recieverEmail = email;
    await sendEmail(recieverEmail, dataDetails, subject, emailFileName);

    res.status(200).send({
      message:
        "OTP sent to your email. Please verify to complete registration.",
      email: email,
    });
  } catch (error) {
    next(error);
  }
};

module.exports.verifyOTPAndCreateAccount = async (io, req, res, next) => {
  try {
    const { email: rawEmail, otp } = req.body;

    if (!rawEmail || !otp) {
      return res.status(400).send({ message: "Email and OTP are required!" });
    }
    const email = String(rawEmail).trim().toLowerCase();

    const tempUserRecord = await TempUser.findOne({ email });
    if (!tempUserRecord) {
      return res
        .status(400)
        .send({ message: "Invalid request or OTP expired" });
    }

    if (tempUserRecord.otpExpires < new Date()) {
      await TempUser.deleteOne({ email });
      return res
        .status(400)
        .send({ message: "OTP has expired. Please register again." });
    }

    if (tempUserRecord.otp !== otp) {
      return res.status(400).send({ message: "Invalid OTP" });
    }

    // Someone else may have registered this phone number while this OTP was
    // pending; check again right before creating the account.
    if (tempUserRecord.phone_normalized) {
      const phoneTaken = await Customer.exists({
        phone_normalized: tempUserRecord.phone_normalized,
      });
      if (phoneTaken) {
        await TempUser.deleteOne({ email });
        return res.status(409).send({
          message:
            "An account with this phone number already exists. Please register again with a different number.",
        });
      }
    }

    const newRole = Number(tempUserRecord.role);
    let data;
    try {
      data = await Customer.create({
        first_name: tempUserRecord.first_name,
        last_name: tempUserRecord.last_name,
        phone_number: tempUserRecord.phone_number,
        email: tempUserRecord.email,
        password: tempUserRecord.password,
        role: tempUserRecord.role,
        ...(REFERRER_ROLES.includes(newRole) && {
          referral_code: await generateUniqueCode(),
        }),
        ...(typeof tempUserRecord.availability === "boolean" && {
          availability: tempUserRecord.availability,
        }),
      });
    } catch (err) {
      // The unique index is the last line of defence against a race.
      if (err?.code === 11000 && err?.keyPattern?.phone_normalized) {
        await TempUser.deleteOne({ email });
        return res.status(409).send({
          message:
            "An account with this phone number already exists. Please register again with a different number.",
        });
      }
      throw err;
    }

    // Link to whoever referred them. Never blocks sign-up if it fails.
    if (tempUserRecord.referral_code) {
      try {
        const referrer = await findReferrerByCode(tempUserRecord.referral_code);
        await attachReferral({
          referredId: data._id,
          referrer,
          code: tempUserRecord.referral_code,
        });
      } catch (err) {
        console.error("Failed to record referral:", err);
      }
    }

    await TempUser.deleteOne({ email });

    const onboardingType =
      data.role === 6000
        ? "marketrep"
        : data.role === 7000
          ? "rider"
          : "customer";
    // Admins are internal staff: they must not get the shopper welcome email
    // or be announced to the other admins as a new "customer".
    const onboardingTasks =
      data.role === 5000
        ? []
        : await Promise.allSettled([
            sendWelcomeEmail(onboardingType, {
              email: data.email,
              firstName: data.first_name,
            }),
            notifyAdminOnboarded(io, onboardingType, data),
          ]);
    onboardingTasks.forEach((result, index) => {
      if (result.status === "rejected") {
        console.error(
          `Account onboarding notification ${index} failed:`,
          result.reason,
        );
      }
    });

    if (newRole === 2001) {
      await notifyUser(io, data, {
        category: "onboarding",
        title: "Your Nushopa account is ready",
        message:
          "Your customer account is fully onboarded. You can now shop on Nushopa.",
        metadata: { userType: "customer" },
        channels: ["push"],
      });
    }

    // Admin sign-ups are staff, not customers: no "new account" alert for them.
    if (data.role !== 5000) {
      const accountNotification = await Notification.create({
        title: "A new account has been created",
        full_name: `${tempUserRecord.first_name.trim()} ${tempUserRecord.last_name.trim()}`,
        category: "account-creation",
      });
      emitAdminNotification(io, accountNotification);
    }
    // Web: httpOnly cookie only. Mobile: token returned in the body.
    const { platform, token } = await issueAuth(req, res, {
      userId: data._id,
      role: data.role,
    });

    // Don't leak the password hash
    const { password, ...safeData } = data.toObject();

    const responseBody = {
      message: "Account created successfully!",
      data: safeData,
    };
    if (platform === "mobile") Object.assign(responseBody, { token });

    res.status(201).send(responseBody);
  } catch (error) {
    next(error);
  }
};

module.exports.resendOTP = async (req, res, next) => {
  try {
    const rawEmail = req.body.email;

    if (!rawEmail) {
      return res.status(400).send({ message: "Email is required!" });
    }
    const email = String(rawEmail).trim().toLowerCase();

    const tempUserRecord = await TempUser.findOne({ email });
    if (!tempUserRecord) {
      return res
        .status(400)
        .send({ message: "No pending registration found for this email" });
    }

    const otp = otpGenerator.generate(6, {
      upperCaseAlphabets: false,
      lowerCaseAlphabets: false,
      specialChars: false,
    });

    tempUserRecord.otp = otp;
    tempUserRecord.otpExpires = new Date(Date.now() + 10 * 60 * 1000);
    await tempUserRecord.save();

    const subject = "Verify Your Email - Nushopa";
    const emailFileName = "otpVerificationTemp";
    const dataDetails = {
      first_name: tempUserRecord.first_name,
      last_name: tempUserRecord.last_name,
      email: tempUserRecord.email,
      otp,
    };
    const recieverEmail = email;
    await sendEmail(recieverEmail, dataDetails, subject, emailFileName);

    res.status(200).send({
      message: "New OTP sent to your email.",
      email: email,
    });
  } catch (error) {
    next(error);
  }
};

module.exports.loginUser = async (req, res, next) => {
  try {
    const {
      identifier,
      email,
      phone_number,
      password: pass,
      role: reqRole,
    } = req.body;

    const requestedRole =
      reqRole === undefined || reqRole === null || reqRole === ""
        ? null
        : Number(reqRole);
    const loginId = String(identifier ?? email ?? phone_number ?? "").trim();

    if (!loginId || !pass) {
      return res
        .status(400)
        .send({ message: "Email or phone number and password are required" });
    }

    let candidates = [];
    if (looksLikeEmail(loginId)) {
      const byEmail = await Customer.findOne({ email: loginId.toLowerCase() });
      if (byEmail) candidates = [byEmail];
    } else {
      const phone = normalizePhone(loginId);
      if (phone.ok) {
        // Also match numbers saved before phone numbers were normalised.
        candidates = await Customer.find({
          $or: [
            { phone_normalized: phone.value },
            { phone_number: { $in: phoneVariants(phone) } },
          ],
        }).limit(5);
      }
    }

    // Accounts that signed up with Google have no password to check.
    for (const userCheck of candidates) {
      if (!userCheck.password) continue;
      const verifyPassword = await bcrypt.compare(pass, userCheck.password);
      if (!verifyPassword) continue;

      // NEW: block accounts whose role doesn't match the portal signing in.
      if (requestedRole !== null && Number(userCheck.role) !== requestedRole) {
        return res.status(403).send({
          message:
            requestedRole === 2001
              ? "This account is not a customer account. Please sign in on the correct portal."
              : "This account cannot sign in here.",
        });
      }

      // Web: httpOnly cookie only. Mobile: token returned in the body.
      const { platform, token } = await issueAuth(req, res, {
        userId: userCheck._id,
        role: userCheck.role,
      });
      const { password, createdAt, updatedAt, ...others } = userCheck._doc;
      const responseBody = { user: others };
      if (platform === "mobile") Object.assign(responseBody, { token });
      return res.status(200).send(responseBody);
    }

    return res
      .status(401)
      .send({ message: "Invalid email, phone number or password" });
  } catch (error) {
    next(error);
  }
};

module.exports.getAllCustomers = async (req, res, next) => {
  const { page = 1, limit = 20 } = req.query;
  const skip = (page - 1) * limit;

  try {
    authMiddleware(req, res, async () => {
      const role = req.role;
      if (role === 2001)
        return res
          .status(401)
          .send({ message: "You are not authorized to access this route" });
      const customers = await Customer.find()
        .select("-password")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit));

      const totalItems = await Customer.countDocuments();

      return res.status(200).send({
        customers,
        totalItems,
        currentPage: parseInt(page),
        totalPages: Math.ceil(totalItems / limit),
      });
    });
  } catch (error) {
    next(error);
  }
};

module.exports.getSingleCustomer = async (req, res, next) => {
  try {
    let { id } = req.params;
    const customer = await Customer.findById(id).select("-password").lean();
    if (!customer) {
      return res.status(404).send({ message: "Customer not found!" });
    }
    return res.status(200).send({ customer });
  } catch (error) {
    next(error);
  }
};

module.exports.updateProfile = async (req, res, next) => {
  try {
    authMiddleware(req, res, async () => {
      const { userId } = req;

      if (!userId) {
        return res.status(401).send({ message: "Unauthorized" });
      }

      const { fname, lname, availability, phone_number } = req.body;

      if (availability !== undefined && typeof availability !== "boolean") {
        return res
          .status(400)
          .send({ message: "Availability must be true or false" });
      }

      let newPhone;
      if (phone_number !== undefined && phone_number !== "") {
        newPhone = normalizePhone(phone_number);
        if (!newPhone.ok) {
          return res
            .status(400)
            .send({ message: "Enter a valid phone number, e.g. 08031234567" });
        }
        const clash = await Customer.exists({
          phone_normalized: newPhone.value,
          _id: { $ne: userId },
        });
        if (clash) {
          return res.status(409).send({
            message: "That phone number is already used by another account",
          });
        }
      }

      const customer = await Customer.findById(userId);

      if (customer) {
        if (newPhone) customer.phone_number = newPhone.value;
        // Fall back to existing values so sending only `availability`
        // doesn't blank out the required name fields.
        customer.first_name = fname || customer.first_name;
        customer.last_name = lname || customer.last_name;

        if (availability !== undefined) {
          customer.availability = availability;
        }

        const saved = await customer.save();

        if (saved) {
          const { password, createdAt, updatedAt, ...others } = customer._doc;
          return res.status(200).send(others);
        } else {
          return res
            .status(400)
            .send({ message: "An error occured please try again later" });
        }
      } else {
        return res.status(404).send({ message: "Customer not found!" });
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Dedicated availability toggle for the logged-in customer.
 * Route example: PATCH /customer/availability
 */
module.exports.updateCustomerAvailability = async (req, res, next) => {
  try {
    authMiddleware(req, res, async () => {
      const { userId } = req;

      if (!userId) {
        return res.status(401).send({ message: "Unauthorized" });
      }

      const { availability } = req.body;

      if (typeof availability !== "boolean") {
        return res
          .status(400)
          .send({ message: "Availability must be true or false" });
      }

      const customer = await Customer.findByIdAndUpdate(
        userId,
        { availability },
        { returnDocument: "after" },
      ).select("-password");

      if (!customer) {
        return res.status(404).send({ message: "Customer not found!" });
      }

      return res.status(200).send({
        success: true,
        message: `You are now ${availability ? "available" : "unavailable"}`,
        customer,
      });
    });
  } catch (error) {
    next(error);
  }
};

const isMarketRepProfileComplete = (marketRep) => {
  return !!(
    marketRep.city &&
    marketRep.address &&
    marketRep.state &&
    marketRep.id_type &&
    marketRep.date_of_birth &&
    marketRep.proof_Of_Identity
  );
};

module.exports.updateMarketRepProfile = async (req, res, next) => {
  try {
    authMiddleware(req, res, async () => {
      const { userId } = req;

      if (!userId) {
        return res.status(401).send({ message: "Unauthorized" });
      }

      const marketRep = await Customer.findById(userId);

      if (!marketRep) {
        return res
          .status(404)
          .send({ message: "Market representative not found!" });
      }

      if (marketRep.role !== 6000) {
        return res.status(403).send({
          message: "This is only for Market Representatives",
        });
      }

      const {
        city,
        address,
        date_of_birth,
        state,
        id_type,
        profile_picture,
        proof_of_identity,
        availability,
      } = req.body;
      const profileWasComplete = marketRep.profile_completed;

      if (availability !== undefined && typeof availability !== "boolean") {
        return res
          .status(400)
          .send({ message: "Availability must be true or false" });
      }

      if (city !== undefined) marketRep.city = city?.trim() || null;
      if (address !== undefined) marketRep.address = address?.trim() || null;
      if (date_of_birth !== undefined)
        marketRep.date_of_birth = date_of_birth || null;
      if (state !== undefined) marketRep.state = state?.trim() || null;
      if (id_type !== undefined) marketRep.id_type = id_type?.trim() || null;
      if (profile_picture !== undefined)
        marketRep.profile_picture = profile_picture || null;
      if (proof_of_identity !== undefined)
        marketRep.proof_Of_Identity = proof_of_identity || null;
      if (availability !== undefined) marketRep.availability = availability;

      if (!marketRep.status || marketRep.status === "rejected") {
        marketRep.status = "pending";
      }

      // availability is optional and does not affect profile completion
      marketRep.profile_completed = isMarketRepProfileComplete(marketRep);

      await marketRep.save();

      if (!profileWasComplete && marketRep.profile_completed) {
        try {
          await notifyAdminAction(io, {
            category: "market_rep_profile",
            title: "Market rep profile completed",
            message: `${marketRep.first_name} ${marketRep.last_name} completed their profile.`,
            metadata: { marketRepId: String(marketRep._id) },
            channels: ["push", "email"],
          });
        } catch (notifyErr) {
          console.error(
            "Failed to notify admins about completed market rep profile:",
            notifyErr,
          );
        }
      }

      const { password, ...profileData } = marketRep.toObject();

      return res.status(200).send({
        success: true,
        message: "Profile updated successfully",
        profile: profileData,
      });
    });
  } catch (error) {
    console.error("Update Market Rep Profile Error:", error);
    next(error);
  }
};

module.exports.updateDistributorStatus = async (io, req, res, next) => {
  try {
    authMiddleware(req, res, async () => {
      const role = req.role;

      if (role === 2001) {
        return res.status(401).send({
          message: "You are not authorized to access this route",
        });
      }

      const { id } = req.params;
      const { status, reason } = req.body;

      const allowedStatuses = ["approved", "rejected", "pending"];
      if (!status || !allowedStatuses.includes(status)) {
        return res.status(400).send({
          message: `Status must be one of: ${allowedStatuses.join(", ")}`,
        });
      }

      const distributor = await Customer.findOne({ _id: id, role: 6000 });

      if (!distributor) {
        return res.status(404).send({ message: "Distributor not found!" });
      }

      // Guard: don't allow approving an incomplete profile
      if (status === "approved" && !distributor.profile_completed) {
        return res.status(400).send({
          message: "Cannot approve a distributor with an incomplete profile.",
        });
      }

      distributor.status = status;
      await distributor.save();

      const { password, ...profileData } = distributor.toObject();

      if (status !== "pending") {
        const approved = status === "approved";
        const title = approved
          ? "Market rep onboarding approved"
          : "Market rep onboarding declined";
        await notifyUser(io, distributor, {
          category: "onboarding_status",
          title,
          message: approved
            ? "Your market representative account has been approved."
            : `Your market representative application was declined.${reason ? ` Reason: ${reason}` : ""}`,
          metadata: { status, ...(reason ? { reason } : {}) },
          channels: ["push", "email"],
        });
      }

      return res.status(200).send({
        success: true,
        message: `Distributor ${status} successfully`,
        distributor: profileData,
      });
    });
  } catch (error) {
    console.error("Update Distributor Status Error:", error);
    next(error);
  }
};

module.exports.deleteCustomer = async (req, res, next) => {
  try {
    authMiddleware(req, res, async () => {
      const role = req.role;
      if (role === 2001)
        return res
          .status(401)
          .send({ message: "You are not authorized to access this route" });
      const { id } = req.params;

      const customer = await Customer.findById(id);
      if (!customer) {
        return res.status(404).send({ message: "Customer not found!" });
      }

      await Customer.findByIdAndDelete(id);
      return res.status(200).send({ message: "Customer deleted successfully" });
    });
  } catch (error) {
    next(error);
  }
};

module.exports.deleteOwnProfile = async (req, res, next) => {
  try {
    authMiddleware(req, res, async () => {
      const { userId } = req;

      if (!userId) {
        return res.status(401).send({ message: "Unauthorized" });
      }

      const customer = await Customer.findById(userId);
      if (!customer) {
        return res.status(404).send({ message: "Customer not found!" });
      }

      await Customer.findByIdAndDelete(userId);

      // Kill the session immediately: blacklist the current token and
      // clear the cookie so it can't be reused after the account is gone.
      await killSession(req, res);

      return res.status(200).send({
        success: true,
        message: "Your account has been deleted successfully",
      });
    });
  } catch (error) {
    next(error);
  }
};

module.exports.forgetPassword = async (req, res, next) => {
  try {
    const { email } = req.body;

    if (!email)
      return res.status(400).send({ message: "All Fields Are Required!" });

    const exitMail = await Customer.findOne({ email });
    if (!exitMail)
      return res.status(404).send({
        message: "Email Not Found, Please Verify Your Email And Try Again",
      });

    const otp = otpGenerator.generate(6, {
      lowerCaseAlphabets: false,
      upperCaseAlphabets: false,
      specialChars: false,
    });

    const existingForget = await Forget.findOne({ user_id: exitMail._id });
    if (existingForget) {
      await Forget.deleteOne({ user_id: exitMail._id });
    }

    const forgetInstance = new Forget({
      user_id: exitMail._id,
      otp: otp,
    });

    await forgetInstance.save();

    const subject = "Your Nushopa Password Reset Code";
    const emailFileName = "forgotPasswordTemp";
    const dataDetails = {
      first_name: exitMail.first_name,
      email: exitMail.email,
      otp,
    };

    await sendEmail(exitMail.email, dataDetails, subject, emailFileName);

    return res
      .status(200)
      .send({ success: true, message: "Reset code sent to your email." });
  } catch (error) {
    console.error("forgetPassword error:", error);
    next(error);
  }
};

module.exports.verifyCode = async (req, res, next) => {
  try {
    const { email, code } = req.body;

    if (!email || !code)
      return res.status(422).send({ message: "All Fields Are Required!" });

    const user = await Customer.findOne({ email });
    if (!user)
      return res
        .status(404)
        .send({ message: "No account Found with this email!" });

    const value = await Forget.findOne({ user_id: user._id });

    if (!value) {
      return res.status(400).send({
        message: "No reset request found. Please request a new code.",
      });
    }

    if (value.otp === code) {
      await Forget.deleteMany({ user_id: user._id });
      return res.status(200).send(true);
    } else {
      return res.status(400).send({ message: "Invalid code!" });
    }
  } catch (error) {
    next(error);
  }
};

module.exports.updateUserPassword = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password)
      return res.status(422).send({ message: "All Fields Are Required!" });

    const user = await Customer.findOne({ email });
    if (!user)
      return res
        .status(404)
        .send({ message: "No account Found with this emaill!" });

    const hashPassword = await bcrypt.hash(password, 13);

    user.password = hashPassword;
    const saved = await user.save();

    if (saved) {
      return res.status(200).send(true);
    } else {
      return res
        .status(400)
        .send({ message: "Unable to update your password." });
    }
  } catch (error) {
    next(error);
  }
};

module.exports.getCustomerCountByMonth = async (req, res, next) => {
  try {
    const customers = await Customer.find();
    const customerCountByMonth = {};

    customers.forEach((customer) => {
      const date = new Date(customer.createdAt);
      const month = date.toLocaleString("default", { month: "short" });

      if (!customerCountByMonth[month]) {
        customerCountByMonth[month] = 1;
      } else {
        customerCountByMonth[month]++;
      }
    });

    res.status(200).json({ customerCountByMonth });
  } catch (error) {
    res
      .status(500)
      .json({ error: "Error calculating total customers by month" });
  }
};

module.exports.getAllDistributors = async (req, res, next) => {
  const { page = 1, limit = 20, assignmentEligible } = req.query;
  const skip = (page - 1) * limit;

  try {
    authMiddleware(req, res, async () => {
      const role = req.role;
      if (role === 2001) {
        return res.status(401).send({
          message: "You are not authorized to access this route",
        });
      }

      const filter = { role: 6000 };
      if (assignmentEligible === "true") {
        Object.assign(filter, { status: "approved", profile_completed: true });
        for (const field of [
          "first_name",
          "last_name",
          "email",
          "phone_number",
          "city",
          "address",
          "state",
          "id_type",
          "proof_Of_Identity",
        ]) {
          filter[field] = { $type: "string", $regex: "\\S" };
        }
        filter.date_of_birth = { $type: "date" };
      }
      const distributors = await Customer.find(filter)
        .select("-password")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean();

      const totalDistributors = await Customer.countDocuments(filter);

      return res.status(200).send({
        distributors,
        totalDistributors,
        currentPage: parseInt(page),
        totalPages: Math.ceil(totalDistributors / parseInt(limit)),
      });
    });
  } catch (error) {
    next(error);
  }
};

module.exports.getSingleDistributor = async (req, res, next) => {
  try {
    authMiddleware(req, res, async () => {
      const { id } = req.params;
      const distributor = await Customer.findOne({
        _id: id,
        role: 6000,
      })
        .select("-password")
        .lean();

      if (!distributor) {
        return res.status(404).send({ message: "Distributor not found!" });
      }

      return res.status(200).send({ distributor });
    });
  } catch (error) {
    next(error);
  }
};

module.exports.getProfileDetails = async (req, res, next) => {
  try {
    authMiddleware(req, res, async () => {
      const { userId } = req;

      if (!userId) {
        return res.status(401).send({ message: "Unauthorized" });
      }

      const customer = await Customer.findById(userId)
        .select("-password")
        .lean();

      if (!customer) {
        return res.status(404).send({ message: "Customer not found!" });
      }

      return res.status(200).send({
        success: true,
        message: "Profile details retrieved successfully",
        customer,
      });
    });
  } catch (error) {
    next(error);
  }
};

module.exports.logoutUser = async (req, res, next) => {
  try {
    const token = getRequestToken(req);

    if (!token) {
      return res.status(401).json({ message: "No active session" });
    }

    await killSession(req, res);

    return res.status(200).json({
      message: "Logged out successfully",
      success: true,
    });
  } catch (error) {
    next(error);
  }
};

module.exports.googleAuth = (req, res, next) => {
  const platform = req.query.platform === "mobile" ? "mobile" : "web";
  const csrfToken = crypto.randomBytes(16).toString("hex");
  const state = Buffer.from(JSON.stringify({ csrfToken, platform })).toString(
    "base64url",
  );

  res.cookie("google_oauth_state", csrfToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 5 * 60 * 1000,
  });

  passport.authenticate("google", {
    scope: ["profile", "email"],
    state,
  })(req, res, next);
};

module.exports.googleCallback = (req, res, next) => {
  passport.authenticate("google", { session: false }, async (err, customer) => {
    try {
      const returnedStateRaw = req.query.state;
      const savedCsrfToken = req.cookies?.google_oauth_state;
      res.clearCookie("google_oauth_state", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
      });

      let platform = "web";
      let returnedCsrfToken;

      try {
        const decoded = JSON.parse(
          Buffer.from(returnedStateRaw, "base64url").toString(),
        );
        platform = decoded.platform === "mobile" ? "mobile" : "web";
        returnedCsrfToken = decoded.csrfToken;
      } catch {
        // malformed state: treat as invalid below
      }

      const isValidState =
        returnedCsrfToken &&
        savedCsrfToken &&
        returnedCsrfToken === savedCsrfToken;

      const redirectWithError = (message) => {
        const encoded = encodeURIComponent(message);
        if (platform === "mobile") {
          return res.redirect(
            `${process.env.APP_SCHEME}://auth-callback?error=${encoded}`,
          );
        }
        return res.redirect(
          `${process.env.F_URL}/auth/callback?error=${encoded}`,
        );
      };

      if (!isValidState) return redirectWithError("invalid_state");
      if (err || !customer) return redirectWithError("google_auth_failed");

      if (platform === "mobile") {
        const accessToken = signToken({
          userId: customer._id,
          role: customer.role,
        });
        return res.redirect(
          `${process.env.APP_SCHEME}://auth-callback?accessToken=${accessToken}`,
        );
      }

      const accessToken = signToken({
        userId: customer._id,
        role: customer.role,
      });
      res.cookie(ACCESS_COOKIE_NAME, accessToken, cookieOptions());
      return res.redirect(`${process.env.F_URL}/auth/callback`);
    } catch (error) {
      next(error);
    }
  })(req, res, next);
};
