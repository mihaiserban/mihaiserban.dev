import React from "react";
import Layout from "../components/layout";
import SEO from "../components/SEO";

const PrivacyPage = () => (
  <Layout>
    <SEO
      title="Privacy policy - Mihai Serban"
      description="Privacy policy for TikTok Crosspost, a personal tool that publishes Mihai Serban's own videos to his YouTube, Facebook and Instagram accounts."
      pathname="/privacy"
    />
    <div className="md-remark">
      <h1>Privacy policy</h1>
      <p>Last updated: 19 December 2026</p>

      <h2>TikTok Crosspost</h2>
      <p>
        TikTok Crosspost is a personal tool written and used only by Mihai Serban. It runs on his own computer and
        publishes videos he created, from his own TikTok account, to his own YouTube channel, Facebook Page and
        Instagram account. It is not offered to other people and has no other users.
      </p>

      <h2>What data the tool uses</h2>
      <ul>
        <li>
          Sign-in tokens for Mihai Serban&apos;s own Google (YouTube), Facebook and Instagram accounts, used only to
          upload his videos and their captions.
        </li>
        <li>The video files and captions from his own TikTok account, stored on his computer.</li>
        <li>A local log of what was uploaded, where and when.</li>
      </ul>
      <p>
        The tool does not collect, read or store data about any other person. It does not read comments, messages,
        subscribers, followers or viewer data.
      </p>

      <h2>Storage and sharing</h2>
      <p>
        All tokens, files and logs stay on Mihai Serban&apos;s computer. Nothing is sent to any server other than the
        YouTube, Facebook and Instagram APIs used to publish the videos. No data is sold or shared with anyone.
      </p>

      <h2>YouTube API Services</h2>
      <p>
        TikTok Crosspost uses YouTube API Services to upload videos. By using it you agree to the{" "}
        <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">
          YouTube Terms of Service
        </a>
        . Google&apos;s handling of data is described in the{" "}
        <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">
          Google Privacy Policy
        </a>
        . Access can be revoked at any time from the{" "}
        <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">
          Google security settings page
        </a>
        .
      </p>

      <h2>Meta platforms</h2>
      <p>
        Publishing to Facebook and Instagram uses Meta&apos;s Graph API. Access can be removed at any time from the
        Facebook settings under Apps and websites.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about this policy: <a href="mailto:mihaiserban2@gmail.com">mihaiserban2@gmail.com</a>
      </p>
    </div>
  </Layout>
);

export default PrivacyPage;
